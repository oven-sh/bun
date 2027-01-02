//! TCP/TLS socket JS bindings (`Bun.connect` / `Bun.listen` socket wrappers).

use core::cell::Cell;
use core::ffi::{c_char, c_int, c_uint};
use core::ptr::{self, NonNull};

use crate::dispatch::fold;
use crate::generated_bindgen::socket_body::{
    AnySocket, BunSocket, SocketHandle, js_TCPSocket, js_TLSSocket,
};
use bun_core::EncodedSlice;
use bun_io::JsKeepAlive;
use bun_jsc::EncodedSliceJsc as _;
use bun_jsc::JsCell;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_jsc::bun_string_jsc;
use bun_ptr::{AsCtxPtr as _, CellExt as _, OptionCellExt as _, RefPtr};
// do NOT `use bun_boringssl_sys::SSL` here — it shadows the
// `const SSL: bool` generic param in `NewSocket<SSL>` below, making rustc
// resolve `<SSL>` as a type arg (E0747). Use the qualified path instead.
use bun_boringssl_sys::SSL_CTX;
use bun_core::{self, LosslessFrom, fmt as bun_fmt};
use bun_jsc::SysErrorJsc;
use bun_jsc::{self as jsc, JSGlobalObject, JSValue, JsRef, JsResult, SystemError};
// `bun_jsc::VirtualMachine` is the *module* (alias of `virtual_machine`); name the
// struct directly so `VirtualMachine::get()` resolves as an associated fn.
use super::upgraded_duplex::{ServerVerify, UpgradedDuplex};
use crate::crypto::boringssl_jsc::err_to_js as boringssl_err_to_js;
use crate::node::{BlobOrStringOrBuffer, Encoding, StringObjects, StringOrBuffer};
use crate::socket::SSLConfig;
use crate::socket::ssl_config::ParsedTls;
use bun_boringssl_sys as boringssl_sys;
use bun_core::String as BunString;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_sys as sys;
use bun_uws::vtable::SocketWithExt;
use bun_uws::{self as uws, SocketOwner, SocketOwnerRef, SocketWithOwner, TlsRole};
use bun_uws_sys::udp::SocketBuffer;

/// The `recv()` failure or `SO_ERROR` that uSockets closed the socket with (`> 2`, see `on_close`).
fn read_error_from_close_code(code: c_int) -> sys::Error {
    let errno = uws::SocketGroup::errno(code);
    // libuv reports WSAECONNABORTED as ECONNRESET on the read path (uv__process_tcp_read_req).
    #[cfg(windows)]
    let errno = errno.filter(|errno| *errno != sys::SystemErrno::ECONNABORTED);
    sys::Error::new(
        errno.unwrap_or(sys::SystemErrno::ECONNRESET),
        sys::Tag::read,
    )
}

/// "IPv4" or "IPv6" for the 4 or 16 address bytes uSockets reports, `undefined` for a socket with no such address.
fn ip_family_to_js(global: &JSGlobalObject, address: Option<&[u8]>) -> JSValue {
    match address.map_or(0, <[u8]>::len) {
        4 => global.common_strings().ipv4(),
        16 => global.common_strings().ipv6(),
        _ => JSValue::UNDEFINED,
    }
}

/// The text of the same bytes.
pub(super) fn ip_address_to_js(
    global: &JSGlobalObject,
    address: Option<&[u8]>,
) -> JsResult<JSValue> {
    let address = address.unwrap_or_default();
    let ip: std::net::IpAddr = if let Ok(v4) = <[u8; 4]>::try_from(address) {
        v4.into()
    } else if let Ok(v6) = <[u8; 16]>::try_from(address) {
        v6.into()
    } else {
        return Ok(JSValue::UNDEFINED);
    };
    let mut text_buf = [0u8; 512];
    // `format_ip` strips the port and the brackets of `addr:port` / `[addr]:port`, so a bare `IpAddr` would corrupt IPv6.
    let text =
        bun_fmt::format_ip(&std::net::SocketAddr::new(ip, 0), &mut text_buf).expect("unreachable");
    bun_string_jsc::create_utf8_for_js(global, text)
}

/// `errno` as the status libuv hands a write request's callback.
pub(super) fn uv_status(errno: sys::SystemErrno) -> c_int {
    sys::Error::from_code(errno, sys::Tag::write).js_errno()
}

/// Why a send failed, from uSockets' numbering.
fn send_errno(send_error: c_int) -> sys::SystemErrno {
    // What uSockets reports for a send that left no WSA code.
    if cfg!(windows) && send_error == 1 {
        return sys::SystemErrno::ECONNRESET;
    }
    uws::SocketGroup::errno(send_error).unwrap_or(sys::SystemErrno::ECONNRESET)
}

/// `read_error_from_close_code` for C++: the `closeError` getter of `JSNodeHTTPServerSocket`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__socketReadErrorFromCloseCode(
    global: &JSGlobalObject,
    code: c_int,
) -> JSValue {
    <sys::Error as jsc::SysErrorJsc>::to_js(&read_error_from_close_code(code), global)
}

// ──────────────────────────────────────────────────────────────────────────
// Re-exports
// ──────────────────────────────────────────────────────────────────────────

pub(super) use super::handlers::Handlers;
use super::pending_writes::{Completion, PendingWrites};
use std::rc::Rc;

mod tls_socket_functions;
use crate::api::SSLContextCache::SSLContextCache;
use crate::api::bun::h2_frame_parser::H2FrameParser;
use crate::api::bun_secure_context::SecureContext;
use crate::socket::udp_socket::get_us_error;
pub(crate) use tls_socket_functions::{TlsHandle, describe_cipher};

bun_output::declare_scope!(Socket, visible);
macro_rules! log {
    ($($arg:tt)*) => { bun_output::scoped_log!(Socket, $($arg)*) };
}

fn log_event(name: &str, handlers: &Handlers) {
    let side = match handlers.mode {
        super::SocketMode::Server => "S",
        _ => "C",
    };
    log!("{} {}", name, side);
}

// ──────────────────────────────────────────────────────────────────────────
// ALPN select callback
// ──────────────────────────────────────────────────────────────────────────

/// The socket `on_open` put on the `SSL`, for a BoringSSL callback that has no argument of its own.
fn socket_of_ssl(ssl: &bun_boringssl_sys::SSL) -> Option<RefPtr<TLSSocket>> {
    let this_ptr = tls_socket_functions::ffi::us_ssl_bun_socket(ssl);
    if this_ptr.is_null() {
        return None;
    }
    // SAFETY: a `*mut TLSSocket` (set in on_open, taken back in on_close), which
    // the transport that is driving this handshake holds.
    let this = unsafe { RefPtr::init_ref(this_ptr.cast::<TLSSocket>()) };
    // Same handlers-presence guard as every other dispatch entry point:
    // an idle socket has dropped its Handlers, and the ALPN selection
    // callback can still fire for a connection JS already detached -
    // get_handlers() would panic.
    this.has_handlers().then_some(this)
}

/// Runs `ALPNCallback` before BoringSSL picks the certificate and the session, so its `setKeyCert()` still applies. Returns 0 if it refused.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_alpn_offer(
    ssl: &bun_boringssl_sys::SSL,
    in_: *const u8,
    inlen: c_uint,
) -> c_int {
    let Some(this) = socket_of_ssl(ssl) else {
        return 1;
    };
    let refuse = || {
        this.update_flags(|f| f.insert(Flags::ALPN_REFUSED));
        0
    };
    // Dynamic per-connection ALPN: when the listener's config carries an
    // `alpnCallback` handler, consult it with the client's protocol list (and
    // the SNI name) before the static ALPNProtocols list. The JS handler
    // returns `false` when the server has no ALPNCallback (fall through to
    // the static list), the selected protocol string, or anything else to
    // refuse the connection with a fatal no_application_protocol alert - the
    // same contract as Node's ALPNCallback.
    {
        let handlers = this.get_handlers();
        let callback = handlers.on_alpn_callback();
        if !callback.is_empty() && !in_.is_null() && inlen > 0 {
            // Snapshot the per-loop BIO routing state around everything below that
            // can run JS touching another TLS socket (the callback, its `error`
            // handler, the selection's `toString`, the scope's checkpoint), and
            // restore it on every path back to BoringSSL — after the scope guard
            // below has exited, since this guard is declared first.
            let mut saved = tls_socket_functions::ffi::SavedLoopState::empty();
            // SAFETY: `saved` is dropped before returning to BoringSSL.
            unsafe { tls_socket_functions::ffi::us_internal_ssl_loop_state_save(ssl, &mut saved) };
            // Exited (and, at loop entry, checkpointed) when this block ends or
            // returns, before the loop state is restored.
            let _scope = ScopeExit {
                socket: &this,
                scope: Some(handlers.enter()),
            };
            let global = handlers.global_object;
            let this_value = this.get_this_value(&global);
            let wire_len = inlen as usize;
            // BoringSSL's select-certificate callback is these sockets' landing frame for this
            // event: whatever it leaves pending is folded before returning to C.
            let buffer = match JSValue::create_buffer_from_length(&global, wire_len) {
                Ok(b) => b,
                Err(err) => {
                    fold(Err(err));
                    return refuse();
                }
            };
            if let Some(ab) = buffer.as_array_buffer(&global) {
                // SAFETY: `ab.ptr` points at a fresh `wire_len`-byte JS buffer
                // and `in_` is valid for `inlen` per the callback contract.
                unsafe { core::ptr::copy_nonoverlapping(in_, ab.ptr, wire_len) };
            }
            // SAFETY: nothing else touches `ssl` until the name is copied.
            let servername_js = match unsafe { NonNull::from(ssl).as_mut() }.servername() {
                Some(name) => EncodedSlice::latin1(name).to_js(&global),
                None => JSValue::UNDEFINED,
            };
            let result =
                match callback.call(&global, this_value, &[this_value, servername_js, buffer]) {
                    Ok(v) => v,
                    Err(err) => global.take_exception(err),
                };
            if result.is_termination_exception() {
                return refuse();
            }
            if let Some(err_value) = result.to_error() {
                fold(handlers.call_error_handler(this_value, &[this_value, err_value]));
                return refuse();
            }
            if result.get_boolean() != Some(false) {
                // The server has an ALPNCallback and it answered: a string
                // selects that protocol for this connection; anything else
                // refuses it.
                let chosen = match result.to_utf8(&global) {
                    Ok(chosen) => chosen,
                    Err(err) => {
                        // The selection's ToString threw (a Symbol or a throwing
                        // toString): hand it to `error` like the callback's own
                        // throw, then refuse the protocol.
                        let err_value = global.take_error(err);
                        fold(handlers.call_error_handler(this_value, &[this_value, err_value]));
                        return refuse();
                    }
                };
                let chosen_bytes = chosen.slice();
                if !result.is_string() || chosen_bytes.is_empty() || chosen_bytes.len() > 255 {
                    return refuse();
                }
                let mut wire = Vec::with_capacity(chosen_bytes.len() + 1);
                wire.push(chosen_bytes.len() as u8);
                wire.extend_from_slice(chosen_bytes);
                this.protos.set(Some(wire.into_boxed_slice()));
                // `us_dispatch_alpn_select` runs the standard selection, which now
                // negotiates against the single chosen protocol (and sends the
                // fatal alert if the client did not actually offer it).
            }
        }
    }
    1
}

/// Calls the `tlsCallback` handler from inside the handshake. Returns 1 if it answered `true`.
///
/// # Safety
/// `bun_socket` is the live `TLSSocket` that owns the `SSL`. `a` and `b` are null or readable for their lengths.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn us_dispatch_tls_callback(
    bun_socket: *mut core::ffi::c_void,
    kind: c_int,
    a: *const u8,
    a_len: c_uint,
    b: *const u8,
    b_len: c_uint,
) -> c_int {
    // SAFETY: fn contract.
    let this = unsafe { RefPtr::init_ref(bun_socket.cast::<TLSSocket>()) };
    let Some(handlers) = this.handlers_opt() else {
        return 0;
    };
    let callback = handlers.on_tls_callback();
    if callback.is_empty()
        || handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running
    {
        return 0;
    }
    let _scope = ScopeExit {
        socket: &this,
        scope: Some(handlers.enter()),
    };
    let global = handlers.global_object;
    let this_value = this.get_this_value(&global);
    let to_js = |data: *const u8, len: c_uint| {
        if data.is_null() {
            return Ok(JSValue::UNDEFINED);
        }
        // SAFETY: fn contract.
        jsc::ArrayBuffer::create_buffer(&global, unsafe {
            core::slice::from_raw_parts(data, len as usize)
        })
    };
    let call = || {
        let args = [
            this_value,
            JSValue::js_number_from_int32(kind),
            to_js(a, a_len)?,
            to_js(b, b_len)?,
        ];
        callback.call(&global, this_value, &args)
    };
    match call() {
        Ok(result) => c_int::from(result == JSValue::TRUE),
        Err(err) => {
            fold(Err(err));
            0
        }
    }
}

/// BoringSSL's ALPN select callback for a server whose listen socket has no protocol list of its own.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_alpn_select(
    ssl: &bun_boringssl_sys::SSL,
    out: *mut *const u8,
    outlen: *mut u8,
    in_: *const u8,
    inlen: c_uint,
) -> c_int {
    let Some(this) = socket_of_ssl(ssl) else {
        return boringssl_sys::SSL_TLSEXT_ERR_NOACK;
    };
    if this.flags.get().contains(Flags::ALPN_REFUSED) {
        return boringssl_sys::SSL_TLSEXT_ERR_ALERT_FATAL;
    }
    if let Some(protos) = this.protos.get() {
        if protos.is_empty() {
            return boringssl_sys::SSL_TLSEXT_ERR_NOACK;
        }
        // SAFETY: out/outlen/in are valid per BoringSSL ALPN callback contract.
        let status = unsafe {
            boringssl_sys::SSL_select_next_proto(
                out.cast::<*mut u8>(),
                outlen,
                protos.as_ptr(),
                c_uint::try_from(protos.len()).expect("int cast"),
                in_,
                inlen,
            )
        };
        // Previous versions of Node.js returned SSL_TLSEXT_ERR_NOACK if no protocol
        // match was found. This would neither cause a fatal alert nor would it result
        // in a useful ALPN response as part of the Server Hello message.
        // We now return SSL_TLSEXT_ERR_ALERT_FATAL in that case as per Section 3.2
        // of RFC 7301, which causes a fatal no_application_protocol alert.
        if status == boringssl_sys::OPENSSL_NPN_NEGOTIATED {
            boringssl_sys::SSL_TLSEXT_ERR_OK
        } else {
            boringssl_sys::SSL_TLSEXT_ERR_ALERT_FATAL
        }
    } else {
        boringssl_sys::SSL_TLSEXT_ERR_NOACK
    }
}

// ──────────────────────────────────────────────────────────────────────────
// PSK callback
// ──────────────────────────────────────────────────────────────────────────

/// Asks the `pskCallback` handler for the key of this handshake. See internal.h for the arguments.
///
/// # Safety
/// `psk` is writable for `psk_size` bytes, and `identity` is null or writable for `identity_size`.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn us_dispatch_psk(
    ssl: &bun_boringssl_sys::SSL,
    peer_name: Option<bun_core::CStrRef<'_>>,
    identity: *mut c_char,
    identity_size: c_uint,
    psk: *mut u8,
    psk_size: c_uint,
) -> c_uint {
    let Some(this) = socket_of_ssl(ssl) else {
        return 0;
    };
    let Some(handlers) = this.dispatch_handlers() else {
        return 0;
    };
    let callback = handlers.on_psk_callback();
    if callback.is_empty()
        || handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running
    {
        return 0;
    }
    let peer_name = peer_name.map(|name| name.to_cstr().to_bytes());
    // Decoded with replacement, different identities would reach the callback as one string.
    if identity.is_null() && !peer_name.is_some_and(bun_core::strings::is_valid_utf8) {
        return 0;
    }

    // Its exit runs the handler's microtasks, so it outlasts the copy of the key.
    let _scope = ScopeExit {
        socket: &this,
        scope: Some(handlers.enter()),
    };
    let global = handlers.global_object;
    let this_value = this.get_this_value(&global);
    let ask = || -> JsResult<c_uint> {
        let peer_name = match peer_name {
            Some(name) => bun_string_jsc::create_utf8_for_js(&global, name)?,
            None => JSValue::NULL,
        };
        let answer = callback.call(&global, this_value, &[this_value, peer_name])?;
        if !answer.is_object() {
            return Ok(0);
        }
        if !identity.is_null() {
            let name = answer.get(&global, "identity")?;
            let Some(name) = name.filter(|name| name.is_string_literal()) else {
                return Ok(0);
            };
            let name = name.to_utf8(&global)?;
            let name = name.slice();
            if name.len() >= identity_size as usize || bun_core::strings::contains_char(name, 0) {
                return Ok(0);
            }
            // SAFETY: fn contract. `name` and its terminator fit.
            unsafe {
                ptr::copy_nonoverlapping(name.as_ptr(), identity.cast(), name.len());
                identity.add(name.len()).write(0);
            }
        }
        // Last: JS could resize or detach the view between its length and its bytes.
        let key = answer.get(&global, "psk")?;
        let Some(key) = key.and_then(|key| key.as_array_buffer(&global)) else {
            return Ok(0);
        };
        let key = key.byte_slice();
        if key.len() > psk_size as usize {
            return Ok(0);
        }
        // SAFETY: fn contract. `key` fits.
        unsafe { ptr::copy_nonoverlapping(key.as_ptr(), psk, key.len()) };
        Ok(key.len() as c_uint)
    };
    ask().unwrap_or_else(|err| {
        let err = global.take_error(err);
        if !err.is_termination_exception() {
            fold(handlers.call_error_handler(this_value, &[this_value, err]));
        }
        0
    })
}

// ──────────────────────────────────────────────────────────────────────────
// NewSocket<SSL>
// ──────────────────────────────────────────────────────────────────────────

/// Generic socket wrapper. `SSL = false` → `TCPSocket`, `SSL = true` → `TLSSocket`.
// Methods take `&self` and mutated fields are `Cell`/`JsCell`: a handler can call `socket.write()` while a method runs.
#[repr(C)]
#[derive(bun_ptr::RefCounted)]
pub(crate) struct NewSocket<const SSL: bool> {
    pub(crate) socket: uws::SocketCell<SSL>,
    /// A socket whose close still waits for the peer. `socket` is detached by then, so `terminate()` closes this one.
    closing: uws::SocketCell<SSL>,

    pub(crate) flags: Cell<Flags>,
    pub(crate) ref_count: bun_ptr::RefCount<Self>,
    /// The callbacks this socket dispatches to: shared with its listener and
    /// sibling sockets (server), or with its own reconnects and TLS twin
    /// (client). `None` once the socket has gone idle or been detached, which
    /// every dispatch entry point treats as "nothing left to call".
    ///
    /// `Rc`, not a raw pointer: JS dispatch is reentrant (a `close` handler can
    /// re-enter `connect` and repoint this field) and every dispatching frame
    /// holds its own reference, so the callbacks outlive it.
    pub(crate) handlers: JsCell<Option<Rc<Handlers>>>,
    /// Reference to the JS wrapper. Held strong while the socket is active so the
    /// wrapper cannot be garbage-collected out from under in-flight callbacks, and
    /// downgraded to weak once the socket is closed/inactive so GC can reclaim it.
    pub this_value: JsRef,
    pub poll_ref: JsKeepAlive,
    pub(crate) ref_pollref_on_connect: Cell<bool>,
    /// What `timeout(seconds)` last asked for, or the 120 s of an accepted socket. uSockets keeps only when it's due.
    pub(crate) timeout_seconds: Cell<c_uint>,
    pub(crate) connection: JsCell<Option<super::listener::UnixOrHost>>,
    /// `localAddress`/`localPort` from the connect options: the socket is
    /// bound to this address before connecting. Always a literal IP.
    pub(crate) local_binding: JsCell<Option<super::handlers::LocalBinding>>,
    pub(crate) protos: JsCell<Option<Box<[u8]>>>,
    pub(crate) server_name: JsCell<Option<Box<[u8]>>>,
    pub(crate) buffered_data_for_node_net: JsCell<PendingWrites>,
    pub(crate) bytes_written: Cell<u64>,
    /// Bytes `on_data` received. A TLS socket counts plaintext.
    pub(crate) bytes_read: Cell<u64>,
    /// From [`recycle_read_buffer`]. Weak, so that an idle socket holds no memory.
    spare_read_buffer: Cell<jsc::Weak<()>>,

    h2: Cell<Option<RefPtr<H2FrameParser>>>,
    /// `upgradeTLS` produces two `TLSSocket` wrappers over one
    /// `us_socket_t` (the encrypted view + the raw-bytes view node:net
    /// expects at index 0). The encrypted half holds a ref on the raw half
    /// here so a single `onClose` can retire both — no `Handlers.clone()`,
    /// no second context.
    pub(crate) twin: SocketOwnerRef<Self, SSL>,
    /// Owned copy of the handshake verify error, so `getAuthorizationError()`
    /// keeps its verdict after detach (the live error borrows the `SSL`, and
    /// EPROTO reasons are stack-copied in uSockets).
    pub(crate) verify_error: JsCell<Option<StoredVerifyError>>,
}

/// Associated `Socket` handler type.
pub(super) type SocketHandler<'a, const SSL: bool> = uws::NewSocketHandler<'a, SSL>;

impl<const SSL: bool> Drop for NewSocket<SSL> {
    fn drop(&mut self) {
        self.mark_inactive();
        self.detach_h2();
    }
}

// SAFETY: the kinds of a Bun socket, and one field. `consumer` and `attach_if` are the last use of `s`.
unsafe impl<const SSL: bool> SocketOwner<SSL> for NewSocket<SSL> {
    const KIND: uws::SocketKind = if SSL {
        uws::SocketKind::BunSocketTls
    } else {
        uws::SocketKind::BunSocketTcp
    };

    type Handle = SocketHandler<'static, SSL>;
    fn socket(&self) -> &uws::SocketCell<SSL> {
        &self.socket
    }

    fn on_open(self: RefPtr<Self>, _: SocketHandler<SSL>) {
        fold(Self::on_open(self));
    }
    fn dispatch_data(s: SocketWithOwner<Self, SSL>, data: &[u8]) {
        if let Some(consumer) = Self::read_consumer(&s, data) {
            fold(consumer.on_data(data));
        }
    }
    fn dispatch_writable(s: SocketWithOwner<Self, SSL>) {
        if let Some(consumer) = Self::drain_consumer(&s) {
            fold(consumer.on_writable());
        }
    }
    fn dispatch_handshake(s: SocketWithOwner<Self, SSL>, ok: i32, err: uws::us_bun_verify_error_t) {
        if let Some(this) = Self::attach_if(&s, Self::hears_handshake) {
            fold(Self::on_handshake(this, ok, err));
        }
    }
    fn on_close(self: RefPtr<Self>, s: SocketHandler<SSL>, code: i32) {
        fold(Self::on_close(self, s, code));
    }
    fn on_timeout(self: RefPtr<Self>) {
        fold(Self::on_timeout(self));
    }
    fn on_end(self: RefPtr<Self>, _: SocketHandler<SSL>) {
        fold(Self::on_end(self));
    }
    fn on_connect_error(self: RefPtr<Self>, s: SocketHandler<SSL>, code: i32) {
        jsc::mark_binding!();
        self.forget_socket_without_close_event();
        let errno = uws::SocketGroup::errno(code).unwrap_or(sys::SystemErrno::ECONNREFUSED);
        fold(self.handle_connect_error(errno, s.dns_error()));
    }
}

impl<const SSL: bool> NewSocket<SSL> {
    /// Counts the socket only if the event goes to JS. `begin` runs no script and closes nothing.
    fn consumer(
        s: &SocketWithOwner<Self, SSL>,
        begin: impl FnOnce(&Self) -> bool,
    ) -> Option<Consumer<SSL>> {
        let choose = |this: &RefPtr<Self>| {
            begin(this).then(|| {
                this.h2()
                    .map_or_else(|| Consumer::Js(this.clone()), Consumer::H2)
            })
        };
        // SAFETY: `choose` runs no script and closes nothing.
        unsafe { s.owner().with_owner(choose) }?
    }

    fn drain_consumer(s: &SocketWithOwner<Self, SSL>) -> Option<Consumer<SSL>> {
        let mut own_write_pending = false;
        let consumer = Self::consumer(s, |this| {
            own_write_pending = this.buffered_data_for_node_net.get().is_pending();
            this.begin_drain()
        })?;
        match consumer {
            Consumer::H2(_) if own_write_pending => s.owner().cloned().map(Consumer::JsThenH2),
            consumer => Some(consumer),
        }
    }

    fn read_consumer(s: &SocketWithOwner<Self, SSL>, data: &[u8]) -> Option<Consumer<SSL>> {
        Self::consumer(s, |this| {
            let reads = this.begin_read(data);
            if reads {
                s.attach();
            }
            reads
        })
    }

    /// `None`: a late event, see [`Self::begin_drain`].
    fn attach_if(s: &SocketWithOwner<Self, SSL>, hears: fn(&Self) -> bool) -> Option<RefPtr<Self>> {
        let this = s.owner().cloned().filter(|this| hears(this))?;
        s.attach();
        Some(this)
    }

    pub(super) fn on_transport_open(s: &SocketWithOwner<Self, SSL>) {
        if let Some(this) = Self::attach_if(s, Self::has_handlers) {
            fold(this.on_open());
        }
    }

    /// `socket` is open, or reports its close.
    fn leave_ssl_of(socket: SocketHandler<SSL>) {
        if let Some(ssl) = socket.ssl() {
            // SAFETY: a transport frees its `SSL` after it has reported the close.
            unsafe { tls_socket_functions::ffi::us_ssl_set_bun_socket(&*ssl, ptr::null_mut()) };
        }
    }

    /// What `on_close` lets go of besides `socket`. The raw half shares the socket.
    pub(super) fn forget_socket_without_close_event(&self) {
        self.closing.detach();
        if SSL && let Some(raw) = self.twin.cloned() {
            raw.socket.detach();
            raw.closing.detach();
        }
    }
}

impl TLSSocket {
    /// Who a tapped read goes to.
    pub(super) fn twin_consumer(
        s: &SocketWithExt<SocketOwnerRef<Self, true>>,
        data: &[u8],
    ) -> Option<Consumer<true>> {
        let socket = SocketHandler::from(s);
        // SAFETY: as where `upgrade_tls_impl` attaches the twin. `read_consumer` closes nothing.
        unsafe {
            (s.ext()).with_owner(|tls| {
                Self::read_consumer(&SocketWithOwner::new(&tls.twin, socket), data)
            })
        }?
    }
}

/// Who a read or a drain goes to.
pub(super) enum Consumer<const SSL: bool> {
    Js(RefPtr<NewSocket<SSL>>),
    /// Takes a `keepalive()` before it runs JS.
    H2(bun_ptr::BackRef<H2FrameParser>),
    /// A drain, while a write of the socket's own is pending.
    JsThenH2(RefPtr<NewSocket<SSL>>),
}

impl<const SSL: bool> Consumer<SSL> {
    pub(super) fn on_data(self, data: &[u8]) -> JsResult<()> {
        match self {
            Self::Js(socket) | Self::JsThenH2(socket) => socket.emit_data(data),
            Self::H2(h2) => h2.on_native_read(data),
        }
    }

    fn on_writable(self) -> JsResult<()> {
        match self {
            Self::Js(socket) => socket.emit_drain(),
            Self::H2(h2) => {
                h2.on_native_writable();
                Ok(())
            }
            Self::JsThenH2(socket) => {
                socket.clone().emit_drain()?;
                if let Some(h2) = socket.h2() {
                    h2.on_native_writable();
                }
                Ok(())
            }
        }
    }
}

/// A string whose characters are already the bytes that `encoding` makes of it, if copying them costs more than asking.
fn long_latin1_text(
    global: &JSGlobalObject,
    data: JSValue,
    encoding: JSValue,
) -> JsResult<Option<BunString>> {
    if data.as_string().is_none_or(|text| text.length() < 1024) || !encoding.is_string_literal() {
        return Ok(None);
    }
    Ok(match Encoding::from_js(encoding, global)? {
        Some(Encoding::Latin1 | Encoding::Ascii) => {
            Some(data.to_bun_string(global)?).filter(BunString::is_8bit)
        }
        _ => None,
    })
}

/// Settles `IS_ACTIVE` against the `Handlers` the close callback entered with —
/// it may have synchronously reconnected onto a fresh set.
struct CloseTeardown<'a, const SSL: bool> {
    socket: &'a NewSocket<SSL>,
    entered: &'a Rc<Handlers>,
}

impl<const SSL: bool> Drop for CloseTeardown<'_, SSL> {
    fn drop(&mut self) {
        let this = self.socket;
        if this.handlers_are(self.entered) {
            this.mark_inactive();
        } else if this.flags.get().contains(Flags::IS_ACTIVE) {
            // Reconnected: `connect_finish` re-armed `this_value`/`poll_ref`, so
            // skip the idle teardown and only release what we took.
            this.update_flags(|f| f.remove(Flags::IS_ACTIVE));
            self.entered.mark_inactive();
        }
    }
}

/// The idle teardown is gated on the socket still holding the `Handlers` we entered with:
/// `onConnectError` can reconnect, and we must not tear that connection down.
struct ConnectErrorTeardown<'a, const SSL: bool> {
    socket: &'a NewSocket<SSL>,
    entered: &'a Rc<Handlers>,
}

impl<const SSL: bool> Drop for ConnectErrorTeardown<'_, SSL> {
    fn drop(&mut self) {
        if self.socket.handlers_are(self.entered) {
            self.socket.mark_inactive();
        }
        // No close event follows, which is what the raw half of an `upgradeTLS` pair waits for.
        if self.socket.socket.get().is_detached()
            && let Some(raw) = self.socket.twin.take()
        {
            fold(raw.on_close(Default::default(), 0));
        }
    }
}

/// Balances a [`Handlers::enter`] on every exit path, including `?` returns.
/// Bind it to a named local — `let _ = ...` drops at the end of the statement,
/// running the exit before the user's callback.
struct ScopeExit<'a, const SSL: bool> {
    socket: &'a NewSocket<SSL>,
    scope: Option<super::handlers::Scope<'a>>,
}

impl<const SSL: bool> Drop for ScopeExit<'_, SSL> {
    fn drop(&mut self) {
        if let Some(scope) = self.scope.take() {
            self.socket.exit_scope(scope);
        }
    }
}

impl<const SSL: bool> NewSocket<SSL> {
    // ─── R-2 interior-mutability helpers ─────────────────────────────────────

    /// Read-modify-write the packed `Cell<Flags>` through `&self`.
    #[inline]
    pub(crate) fn update_flags(&self, f: impl FnOnce(&mut Flags)) {
        let mut v = self.flags.get();
        f(&mut v);
        self.flags.set(v);
    }

    // ── codegen accessors ──
    // These hand-roll the `if (ssl) js_TLSSocket else js_TCPSocket`
    // split and route through the codegen'd safe wrappers.
    /// The wrapper takes over `self`.
    pub(crate) fn to_js(self: RefPtr<Self>, global: &JSGlobalObject, strong: bool) -> JSValue {
        fn set_js_ref<T: jsc::HasJsRef>(
            socket: &jsc::WrapperGuard<'_, T>,
            global: &JSGlobalObject,
            strong: bool,
        ) -> JSValue {
            if strong {
                socket.set_js_ref_strong(global);
            } else {
                socket.set_js_ref_weak();
            }
            socket.to_js()
        }
        jsc::mark_binding!();
        let ptr = self.into_raw();
        // SAFETY: `SSL` tells which of the two types `Self` is, so this is the `RefPtr` given up above.
        unsafe {
            if SSL {
                let socket = js_TLSSocket::wrap(RefPtr::from_raw(ptr.cast()), global);
                set_js_ref(&socket, global, strong)
            } else {
                let socket = js_TCPSocket::wrap(RefPtr::from_raw(ptr.cast()), global);
                set_js_ref(&socket, global, strong)
            }
        }
    }
    pub(crate) fn data_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue) {
        jsc::mark_binding!();
        if SSL {
            js_TLSSocket::data_set_cached(this, global, value);
        } else {
            js_TCPSocket::data_set_cached(this, global, value);
        }
    }
    pub(crate) fn data_get_cached(this: JSValue) -> Option<JSValue> {
        jsc::mark_binding!();
        if SSL {
            js_TLSSocket::data_get_cached(this)
        } else {
            js_TCPSocket::data_get_cached(this)
        }
    }
    pub(crate) fn handlers_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue) {
        jsc::mark_binding!();
        if SSL {
            js_TLSSocket::handlers_set_cached(this, global, value);
        } else {
            js_TCPSocket::handlers_set_cached(this, global, value);
        }
    }

    /// A detached socket.
    pub(crate) fn new(handlers: Option<Rc<Handlers>>) -> RefPtr<Self> {
        RefPtr::new(Self {
            socket: Default::default(),
            closing: Default::default(),
            flags: Cell::new(Flags::empty()),
            ref_count: bun_ptr::RefCount::init(),
            handlers: JsCell::new(handlers),
            this_value: JsRef::empty(),
            poll_ref: JsKeepAlive::default(),
            ref_pollref_on_connect: Cell::new(true),
            timeout_seconds: Cell::new(0),
            connection: JsCell::new(None),
            local_binding: JsCell::new(None),
            protos: JsCell::new(None),
            server_name: JsCell::new(None),
            buffered_data_for_node_net: Default::default(),
            bytes_written: Cell::new(0),
            bytes_read: Cell::new(0),
            spare_read_buffer: Cell::default(),
            h2: Cell::new(None),
            twin: SocketOwnerRef::new(None),
            verify_error: JsCell::new(None),
        })
    }

    pub(crate) fn memory_cost(&self) -> usize {
        // Per-socket SSL state (SSL*, BIO pair, handshake buffers) is ~40 KB
        // off-heap. Reporting it lets the GC apply pressure when JS churns
        // through short-lived TLS connections. The raw `[raw, tls]` upgrade
        // twin shares the same SSL* — only the encrypted half reports it.
        let ssl_cost: usize = if SSL && !self.flags.get().contains(Flags::BYPASS_TLS) {
            40 * 1024
        } else {
            0
        };
        self.buffered_data_for_node_net.get().capacity() as usize + ssl_cost
    }

    /// On `false` the rejected `h2` (and the ref it holds) is dropped.
    pub(crate) fn attach_h2(&self, h2: RefPtr<H2FrameParser>) -> bool {
        if self.h2.is_some() {
            return false;
        }
        self.h2.set(Some(h2));
        if SSL {
            self.socket.get().set_splits_short_records(false);
        }
        true
    }

    /// Not a borrow of `self`: the dispatch re-enters JS, which can `detach_h2`.
    fn h2(&self) -> Option<bun_ptr::BackRef<H2FrameParser>> {
        self.h2.read(|h2| h2.as_deref().map(bun_ptr::BackRef::new))
    }

    pub(crate) fn detach_h2(&self) {
        if let Some(h2) = self.h2.take() {
            h2.on_native_close();
        }
    }

    /// Connects to `self.connection`. `Err` is why that failed, and the inner result is what an `on_open` that ran in here left pending. What outlives the call (a connecting socket, an `SSL`, a pipe's TLS engine) takes its own reference on `ssl_ctx`.
    pub(crate) fn do_connect(
        self: &RefPtr<Self>,
        cx: &bun_jsc::JsThread<'_>,
        ssl_ctx: Option<&boringssl_sys::OwnedSslCtx>,
    ) -> Result<JsResult<()>, sys::SystemErrno> {
        let connection = self.connection.get().as_ref();
        let connection = connection.expect("do_connect requires self.connection to be set");

        #[cfg(windows)]
        if !self.flags.get().contains(Flags::WRITE_ONLY_FD) {
            use super::listener::NamedPipe;
            use super::windows_named_pipe::{OwnedSocket, WindowsNamedPipe};
            let mut buf = bun_paths::path_buffer_pool::get();
            match super::listener::named_pipe(connection, buf.as_mut_slice()) {
                Some(NamedPipe::Path(name)) => {
                    let socket = OwnedSocket::of(self.clone());
                    return WindowsNamedPipe::from_path(cx, name, ssl_ctx.cloned(), socket).map(Ok);
                }
                Some(NamedPipe::Fd(fd)) => {
                    let socket = OwnedSocket::of(self.clone());
                    return WindowsNamedPipe::from_fd(cx, fd, ssl_ctx.cloned(), socket).map(Ok);
                }
                None => {}
            }
        }
        let vm = VirtualMachine::get();
        let loop_ = vm.uws_loop();
        let group = vm
            .client_socket_groups_in(cx.context())
            .bun_connect_group::<SSL>(loop_);
        // The loop never closes on a FIN. `on_end` applies `Flags::ENDS_ON_PEER_FIN`.
        let flags: i32 = uws::LIBUS_SOCKET_ALLOW_HALF_OPEN;
        let connect = |target, flags| {
            (group.connect(ssl_ctx.map(|ctx| &**ctx), target, flags, self.clone()))
                .map_err(|_| sys::SystemErrno::from_raw(sys::last_error() as u16))
        };

        use super::handlers::LocalBinding;
        use super::listener::UnixOrHost;
        let local_binding = self.local_binding.with_mut(Option::take);
        match connection {
            UnixOrHost::Host { host, port } => {
                let port = c_int::from(*port);
                let local_z;
                let target = match local_binding {
                    Some(LocalBinding::Fd(fd)) => {
                        uws::ConnectTarget::FromBound(fd, host, Some(port))
                    }
                    Some(LocalBinding::Address(address, local_port)) => {
                        local_z = bun_core::ZBox::from_bytes(&address);
                        uws::ConnectTarget::Host(host, port, Some((local_z.as_zstr(), local_port)))
                    }
                    None => uws::ConnectTarget::Host(host, port, None),
                };
                connect(target, flags)?;
            }
            UnixOrHost::Unix(path) => match local_binding {
                Some(LocalBinding::Fd(fd)) => {
                    connect(uws::ConnectTarget::FromBound(fd, path, None), flags)?
                }
                _ => connect(uws::ConnectTarget::Unix(path), flags)?,
            },
            UnixOrHost::Fd(f) if !SSL && self.flags.get().contains(Flags::WRITE_ONLY_FD) => {
                // SAFETY: `!SSL`, so `Self` is `TCPSocket`.
                let tcp = unsafe { RefPtr::init_ref(self.as_ptr().cast::<TCPSocket>()) };
                return Ok(super::fd_pipe::FdPipe::open(tcp, *f, cx.context()));
            }
            UnixOrHost::Fd(f) => {
                // The fd is connected, so it is registered paused outright; a dial is paused in on_open.
                let flags = if self.flags.get().contains(Flags::PAUSE_ON_CONNECT) {
                    flags | uws::LIBUS_SOCKET_OPEN_PAUSED
                } else {
                    flags
                };
                // `LIBUS_SOCKET_DESCRIPTOR` is `c_int` on POSIX, `SOCKET`
                // (`usize`) on Windows; `Fd::native()` is `c_int` / HANDLE
                // (`*mut c_void`) respectively; cast to bridge the Rust-side `usize` alias.
                let fd = f.native() as uws::LIBUS_SOCKET_DESCRIPTOR;
                connect(uws::ConnectTarget::Fd { fd, ipc: false }, flags)?;
                return Ok(self.clone().on_open());
            }
        }
        Ok(Ok(()))
    }

    pub(crate) fn resume(&self, _: &mut JsScope<'_>) {
        if self.socket.get().is_detached() {
            return;
        }
        log!("resume");
        // The raw half of an upgradeTLS pair is an observation tap; flow
        // control belongs to the TLS half. Pausing the shared fd here would
        // wedge the TLS read path (#15438).
        if self.flags.get().contains(Flags::BYPASS_TLS) {
            return;
        }
        if self.flags.get().contains(Flags::IS_PAUSED) {
            let resumed = self.socket.get().resume_stream();
            self.update_flags(|f| f.set(Flags::IS_PAUSED, !resumed));
        }
    }

    pub(crate) fn pause(&self, _: &mut JsScope<'_>) {
        if self.socket.get().is_detached() {
            return;
        }
        log!("pause");
        if self.flags.get().contains(Flags::BYPASS_TLS) {
            return;
        }
        self.pause_reads();
    }

    fn pause_reads(&self) {
        if !self.flags.get().contains(Flags::IS_PAUSED) {
            let paused = self.socket.get().pause_stream();
            self.update_flags(|f| f.set(Flags::IS_PAUSED, paused));
            self.fail_write_of_stopped_reader();
        }
    }

    /// Consumes `PAUSE_ON_CONNECT`: a TLS client dispatches another handshake after a renegotiation.
    fn pause_on_connect_once(&self) {
        if self.flags.get().contains(Flags::PAUSE_ON_CONNECT) {
            self.update_flags(|f| f.remove(Flags::PAUSE_ON_CONNECT));
            self.pause_reads();
        }
    }

    pub(crate) fn set_keep_alive(
        &self,
        cx: &mut JsScope<'_>,
        enable: bool,
        initial_delay: JsLocal<'_>,
        interval: JsLocal<'_>,
        count: JsLocal<'_>,
    ) -> JsResult<bool> {
        let global = cx.global();

        // As the `_handle` of a `net.Socket`, it is Node's `handle.setKeepAlive()`, which takes seconds.
        if let Some(owner) = self.this_value.try_get().and_then(Self::data_get_cached)
            && let Some(owner) = owner.get_object()
            && (owner.fast_get(global, bun_jsc::BuiltinName::ownsNetHandle)?).is_some()
        {
            let [delay, interval, count] = [initial_delay.to_js(), interval.to_js(), count.to_js()]
                .map(|value| value.get_number().map_or(0, |number| number as u32));
            let socket = self.socket.get();
            return Ok(socket.set_keep_alive(enable, delay)
                && (!enable || socket.set_keep_alive_probes(interval, count)));
        }

        // `initialDelay` is documented in milliseconds; TCP_KEEPIDLE is seconds.
        let initial_delay_ms = u32::try_from(global.validate_integer_range(
            initial_delay.to_js(),
            0i32,
            bun_sql_jsc::jsc::IntegerRange {
                min: 0,
                field_name: b"initialDelay",
                ..Default::default()
            },
        )?)
        .unwrap();
        let initial_delay = initial_delay_ms / 1000;
        log!("setKeepAlive({}, {})", enable, initial_delay);

        Ok(self.socket.get().set_keep_alive(enable, initial_delay))
    }

    pub(crate) fn has_pending_read(&self) -> bool {
        self.socket.get().queued_input() != uws::QueuedInput::None
    }

    pub(crate) fn set_no_delay(&self, no_delay: &[JsLocal<'_>]) -> bool {
        let enabled = no_delay
            .first()
            .is_none_or(|enabled| enabled.to_js().to_boolean());
        log!("setNoDelay({})", enabled);

        if enabled && self.flags.get().contains(Flags::NO_DELAY) && !self.socket.get().is_closed() {
            return true;
        }
        let set = self.socket.get().set_no_delay(enabled);
        if set {
            self.update_flags(|f| f.set(Flags::NO_DELAY, enabled));
        }
        set
    }

    /// `_handle.setTypeOfService(tos)` - returns 0 on success or a negative
    /// platform errno (Node's TCPWrap::SetTypeOfService convention, so the JS
    /// layer can hand it to ErrnoException).
    pub(crate) fn set_type_of_service(
        &self,
        cx: &mut JsScope<'_>,
        tos: JsLocal<'_>,
    ) -> JsResult<i32> {
        let global = cx.global();
        let arg = tos.to_js();
        // node:net rejects NaN with ERR_INVALID_ARG_TYPE, but `validate_integer_range` maps it to the default.
        if arg.get_number().is_some_and(f64::is_nan) {
            return Err(global.throw_invalid_property_type_value(b"tos", b"integer", arg));
        }
        let tos: i32 = global.validate_integer_range(
            arg,
            0i32,
            bun_sql_jsc::jsc::IntegerRange {
                min: 0,
                max: 255,
                field_name: b"tos",
                ..Default::default()
            },
        )?;
        log!("setTypeOfService({})", tos);
        Ok(self.socket.get().set_tos(tos))
    }

    /// `_handle.getTypeOfService()` - returns the value (>= 0) or a negative
    /// platform errno.
    pub(crate) fn get_type_of_service(&self) -> i32 {
        log!("getTypeOfService()");
        self.socket.get().get_tos()
    }

    pub(crate) fn handle_error(self: &RefPtr<Self>, err_value: JSValue) -> JsResult<()> {
        log!("handleError");
        let handlers = self.get_handlers();
        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let scope = handlers.enter();
        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let called = handlers.call_error_handler(this_value, &[this_value, err_value]);
        self.exit_scope(scope);
        called
    }

    /// For who is lent only `&self`: the `node:http2` parser, and what a write leads to.
    pub(crate) fn ref_guard(&self) -> RefPtr<Self> {
        // SAFETY: `self` is the live heap allocation.
        unsafe { RefPtr::init_ref(self.as_ctx_ptr()) }
    }

    fn closes_silently(&self) -> bool {
        self.this_value.is_finalized() || self.flags.get().contains(Flags::CLOSED_SILENTLY)
    }

    /// Completes a write from the event loop, like libuv, not inside the call that closed the handle or stopped its reads.
    fn complete_write_later(&self, handlers: &Rc<Handlers>, status: Option<c_int>) {
        if self.closes_silently() {
            return;
        }
        let global = handlers.global_object;
        let socket = self.ref_guard();
        let this_value = socket.get_this_value(&global);
        if this_value.is_undefined() {
            return;
        }
        let task = Box::new(DeferredWriteCompletion::<SSL> {
            socket,
            this_value: jsc::Strong::create(this_value, &global),
            handlers: Rc::clone(handlers),
            _cell_root: handlers.root_cell(&global),
            status,
        });
        handlers
            .vm
            .event_loop()
            .enqueue_task(jsc::Task::from_boxed(task));
    }

    /// A send failed for good. The transport reads on and closes by itself, and the write ends with that close.
    fn fail_queued_writes(
        &self,
        send_error: c_int,
        record: fn(&mut PendingWrites, sys::SystemErrno),
    ) {
        // The TLS layer has done this itself if a send is what failed.
        if !SSL {
            self.socket.get().reject_send(send_error);
        }
        self.buffered_data_for_node_net
            .with_mut(|b| record(b, send_errno(send_error)));
        self.fail_write_of_stopped_reader();
    }

    /// The transport stays open for a reader. A socket that doesn't read closes a turn later.
    fn fail_write_of_stopped_reader(&self) {
        if self.lost_write_of_stopped_reader()
            && let Some(handlers) = self.handlers.get()
        {
            self.complete_write_later(handlers, None);
        }
    }

    fn lost_write_of_stopped_reader(&self) -> bool {
        self.flags.get().contains(Flags::IS_PAUSED)
            && self.buffered_data_for_node_net.get().is_lost()
    }

    /// The events own a ref: JS can close the socket, which releases the transport's.
    pub(crate) fn on_writable(self: RefPtr<Self>) -> JsResult<()> {
        if !self.begin_drain() {
            return Ok(());
        }
        let Some(h2) = self.h2() else {
            return self.emit_drain();
        };
        if self.buffered_data_for_node_net.get().is_pending() {
            return Consumer::JsThenH2(self).on_writable();
        }
        h2.on_native_writable();
        Ok(())
    }

    /// `false`: a late event, as after a JS-side destroy of a TLS socket over a duplex.
    fn begin_drain(&self) -> bool {
        jsc::mark_binding!();
        self.has_handlers() && !self.socket.get().is_detached()
    }

    fn emit_drain(self: RefPtr<Self>) -> JsResult<()> {
        let handlers = self.get_handlers();
        // The TLS layer couldn't send records it still held.
        let send_error = self.socket.get().rejected_send_error();
        if send_error != 0 {
            if self.has_pending_write() {
                self.fail_queued_writes(send_error, PendingWrites::fail_held_records);
            }
            return Ok(());
        }
        let callback = handlers.on_writable();
        let queue = self.buffered_data_for_node_net.get();
        if callback.is_empty()
            && queue.len() == 0
            && queue.completion() == Completion::None
            && !self.flags.get().contains(Flags::END_AFTER_FLUSH)
        {
            return Ok(());
        }

        let _cell = handlers.keep_cell_alive();
        if !self.internal_flush() || self.socket.get().is_detached() {
            return Ok(());
        }
        if self.has_unsent_bytes() {
            return Ok(());
        }
        let global = handlers.global_object;
        if self.buffered_data_for_node_net.get().completion() == Completion::Owed {
            if !self.holds_unsent_tls_records() {
                self.buffered_data_for_node_net.with_mut(|b| b.take());
                handlers.call_write_complete(self.get_this_value(&global), 0);
            }
            return Ok(());
        }
        if callback.is_empty() {
            return Ok(());
        }

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let _scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        handlers.call_with_socket(callback, self.get_this_value(&global))
    }

    pub(crate) fn on_timeout(self: RefPtr<Self>) -> JsResult<()> {
        jsc::mark_binding!();
        let Some(handlers) = self.dispatch_handlers() else {
            return Ok(());
        };
        log_event("onTimeout", &handlers);
        let callback = handlers.on_timeout();
        if self.this_value.is_finalized() {
            return Ok(());
        }
        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let _scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        // The peer took nothing of `end(data)`'s tail for the whole timeout.
        let tail_timed_out = self.waits_to_send_tail();
        let handled = if callback.is_empty() {
            Ok(())
        } else {
            handlers.call_with_socket(callback, self.get_this_value(&handlers.global_object))
        };
        if tail_timed_out && self.waits_to_send_tail() {
            self.buffered_data_for_node_net
                .with_mut(|b| b.fail(sys::SystemErrno::ETIMEDOUT));
            self.mark_inactive();
        }
        handled
    }

    /// Bytes are queued, or the TLS layer holds the last records of `end(data)`.
    fn has_unsent_bytes(&self) -> bool {
        let queue = self.buffered_data_for_node_net.get();
        queue.len() > 0
            || (SSL && self.flags.get().contains(Flags::QUEUED_TAIL) && !queue.is_lost())
    }

    fn has_pending_write(&self) -> bool {
        self.buffered_data_for_node_net.get().is_pending() || self.has_unsent_bytes()
    }

    fn waits_to_send_tail(&self) -> bool {
        self.flags.get().contains(Flags::END_AFTER_FLUSH)
            && self.has_unsent_bytes()
            && !self.socket.get().is_detached()
    }

    /// The raw half of an `upgradeTLS` pair asks for its TLS half, which the events of the socket they share go to.
    fn tls_half_waits_to_send_tail(&self) -> bool {
        if !self.flags.get().contains(Flags::BYPASS_TLS) {
            return false;
        }
        let tls_half = self.socket.get().ext::<SocketOwnerRef<Self, SSL>>();
        // SAFETY: the socket of a pair stays a `BunSocketTls`, and the question runs no script.
        tls_half.and_then(|ext| unsafe { (*ext).with_owner(|tls| tls.waits_to_send_tail()) })
            == Some(true)
    }

    /// Closes an ended socket once its tail is sent. Until then the socket's own timeout runs, from each send that moved bytes.
    fn close_if_flushed(&self) {
        if SSL
            && self.waits_to_send_tail()
            && self.buffered_data_for_node_net.get().len() == 0
            && !self.holds_unsent_tls_records()
        {
            self.update_flags(|f| f.remove(Flags::QUEUED_TAIL));
        }
        if self.can_end_after_flush() {
            self.mark_inactive();
        } else {
            self.arm_tail_timeout();
        }
    }

    fn arm_tail_timeout(&self) {
        if self.timeout_seconds.get() > 0 && self.waits_to_send_tail() {
            self.socket.get().set_timeout(self.timeout_seconds.get());
        }
    }

    /// The callbacks an event goes to. `None` for a late event: the socket is detached, or a JS-side destroy released them (TLS over a Duplex).
    fn dispatch_handlers(&self) -> Option<Rc<Handlers>> {
        if self.socket.get().is_detached() {
            return None;
        }
        self.handlers_opt()
    }

    /// This socket's callbacks. Panics if it has none — every dispatch entry
    /// point checks [`has_handlers`](Self::has_handlers) first.
    ///
    /// Returns a fresh `Rc`, so JS re-entrancy from the caller (a `close`
    /// handler that reconnects, an `upgradeTLS` that transfers the handlers to
    /// a twin) cannot free the callbacks the caller is still reading.
    pub(crate) fn get_handlers(&self) -> Rc<Handlers> {
        self.handlers_opt().expect("No handlers set on Socket")
    }

    #[inline]
    pub(crate) fn handlers_opt(&self) -> Option<Rc<Handlers>> {
        self.handlers.get().clone()
    }

    #[inline]
    pub(crate) fn has_handlers(&self) -> bool {
        self.handlers.get().is_some()
    }

    /// True when this socket still points at `handlers` — false once a
    /// re-entrant reconnect or `upgradeTLS` repointed it.
    #[inline]
    fn handlers_are(&self, handlers: &Rc<Handlers>) -> bool {
        matches!(self.handlers.get(), Some(h) if Rc::ptr_eq(h, handlers))
    }

    #[inline]
    fn take_handlers(&self) -> Option<Rc<Handlers>> {
        self.handlers.with_mut(|h| h.take())
    }

    /// The event-loop exit drains microtasks, during which a synchronous
    /// reconnect may repoint `self.handlers` at a fresh `Handlers` — only
    /// release the socket's own reference when it still holds the one we
    /// entered with, which the `Scope` itself carries.
    #[inline]
    fn exit_scope(&self, scope: super::handlers::Scope<'_>) {
        let entered = scope.handlers;
        scope.exit_event_loop();
        // A dial counts as active once it opens, and needs its handlers to report how it ended.
        let is_dialing = || !self.socket.get().is_detached();
        if scope.mark_inactive() && self.handlers_are(entered) && !is_dialing() {
            self.handlers.set(None);
        }
    }

    /// `self` is the ref the failed attempt held.
    ///
    /// `dns_error` is `getaddrinfo(3)`'s return code when the name lookup failed, and `errno` means nothing then.
    /// `Err` is what the `connectError`/`error` handler or a promise
    /// rejection left pending; the socket is released either way (guards).
    pub(crate) fn handle_connect_error(
        self: RefPtr<Self>,
        errno: sys::SystemErrno,
        dns_error: i32,
    ) -> JsResult<()> {
        let handlers = self.get_handlers();
        log!(
            "onConnectError {} ({}, {})",
            if handlers.mode == super::SocketMode::Server {
                "S"
            } else {
                "C"
            },
            errno,
            self.ref_count.get()
        );
        self.discard_queued_writes();

        let vm = handlers.vm;
        self.poll_ref.unref_on_next_tick(bun_io::js_vm_ctx());

        // The deferred `mark_inactive()` is gated on the `Handlers` captured
        // before the user callback runs: `onConnectError` can synchronously
        // re-enter `connect()` and — via `do_connect()`'s `UnixOrHost::Fd`
        // branch — reach `on_open()`/`mark_active()` for a *fresh* `Handlers`
        // before this guard drops. Without the gate the deferred
        // `mark_inactive()` would tear down that newly activated connection.
        // When no reconnect happened the socket never opened, so `IS_ACTIVE`
        // is unset and the call is a no-op either way.
        let cleanup = ConnectErrorTeardown {
            socket: &self,
            entered: &handlers,
        };

        if vm.script_execution_status() != jsc::ScriptExecutionStatus::Running
            || self.this_value.is_finalized()
        {
            drop(cleanup);
            return Ok(());
        }

        let callback = handlers.on_connect_error();
        let global = handlers.global_object;
        // A failed name lookup is reported as the resolver error
        // (`getaddrinfo ENOTFOUND <hostname>`, `syscall`/`hostname` set),
        // matching `node:dns`.
        let dns_err = bun_dns::getaddrinfo_error(dns_error).filter(|_| dns_error != 0);
        let err = if let Some(dns_err) = dns_err {
            let hostname: &[u8] = match self.connection.get() {
                Some(super::listener::UnixOrHost::Host { host, .. }) => host,
                _ => b"",
            };
            crate::dns_jsc::answer_jsc::system_error_with_syscall_and_hostname(
                dns_err,
                b"getaddrinfo",
                hostname,
            )
        } else {
            let mut err = SystemError::from(
                sys::Error::new(errno, sys::Tag::connect).to_shell_system_error(),
            );
            err.message = BunString::static_("Failed to connect");
            err
        };

        let _scope_guard = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        if callback.is_empty() {
            // Connection failed before open; allow the wrapper to be GC'd
            // regardless of whether this path is promise-backed (e.g. the
            // duplex TLS upgrade flow has no connect promise).
            self.this_value.downgrade();
            if let Some(promise) = handlers.take_promise() {
                // reject the promise on connect() error
                let js_promise = promise.as_promise().unwrap();
                let err_value = err.to_error_instance_with_async_stack(&global, js_promise);
                js_promise.reject(&global, Ok(err_value))?;
            }

            return Ok(());
        }

        let this_value = self.get_this_value(&global);
        this_value.ensure_still_alive();
        // Connection failed before open; allow the wrapper to be GC'd once this
        // callback returns. The on-stack `this_value` keeps it alive for the call.
        self.this_value.downgrade();

        let err_for_promise = err.clone();
        let err_value = err.to_error_instance(&global);
        // What the handler throws is treated as the error it reports (below);
        // what it leaves pending beyond that (a termination) is the `Err`.
        let result = match callback.call(&global, this_value, &[this_value, err_value]) {
            Ok(v) => v,
            Err(e) => global.take_exception(e),
        };
        if global.has_exception() {
            return Err(jsc::JsError::Thrown);
        }

        if let Some(err_val) = result.to_error() {
            match handlers.reject_promise(err_val)? {
                true => return Ok(()),
                false => {
                    handlers.handler_threw(this_value, err_val)?;
                }
            }
        } else if let Some(val) = handlers.take_promise() {
            // They've defined a `connectError` callback
            // The error is effectively handled, but we should still reject the promise.
            let promise = val.as_promise().unwrap();
            let err_ = err_for_promise.to_error_instance_with_async_stack(&global, promise);
            promise.reject_as_handled(&global, err_)?;
        }

        // `_scope_guard` (declared after `cleanup`) drops first → scope.exit();
        // then `cleanup` → mark_inactive.
        Ok(())
    }

    pub(crate) fn mark_active(&self) {
        if !self.flags.get().contains(Flags::IS_ACTIVE) {
            let handlers = self.get_handlers();
            handlers.mark_active();
            self.update_flags(|f| f.insert(Flags::IS_ACTIVE));
            // Keep the JS wrapper alive while the socket is active.
            // `getThisValue` may not have been called yet (e.g. server-side
            // sockets without default data), in which case the ref is still
            // empty and there's nothing to upgrade.
            if self.this_value.is_not_empty() {
                self.this_value.upgrade(&handlers.global_object);
            }
        }
    }

    /// Runs `send` over the queued bytes. It can run JS that closes the socket (a TLS callback, a Duplex transport), and `on_close` must not free them under it.
    fn send_queued<R>(&self, send: impl FnOnce(&[u8]) -> R) -> R {
        let nested = self.flags.get().contains(Flags::SENDING_QUEUE);
        self.update_flags(|f| f.insert(Flags::SENDING_QUEUE));
        let result = send(self.buffered_data_for_node_net.get().slice());
        self.update_flags(|f| f.set(Flags::SENDING_QUEUE, nested));
        result
    }

    /// Frees the bytes the socket will never take. node:net hears how its write ended. For anyone else, `close(socket, error)` reports a failure.
    fn discard_queued_writes(&self) {
        // Otherwise `send_queue` frees them when its send returns.
        if !self.flags.get().contains(Flags::SENDING_QUEUE) {
            self.buffered_data_for_node_net.with_mut(|b| b.clear());
        }
        let status = match self.buffered_data_for_node_net.get().completion() {
            Completion::None => return,
            Completion::Owed | Completion::Reset => sys::SystemErrno::ECANCELED,
            Completion::Failed(errno) => errno,
        };
        if let Some(handlers) = self.handlers.get()
            && !handlers.on_write_complete().is_empty()
        {
            self.buffered_data_for_node_net
                .with_mut(|b| b.take_completion());
            self.complete_write_later(handlers, Some(uv_status(status)));
        }
    }

    /// Takes the error of the bytes that were lost, if any. `send_error` is the one uSockets closed the socket for.
    fn take_failed_write(&self, send_error: c_int) -> Option<sys::SystemErrno> {
        if self.flags.get().contains(Flags::SENDING_QUEUE) {
            return None;
        }
        if send_error != 0 && self.has_pending_write() {
            self.buffered_data_for_node_net
                .with_mut(|b| b.fail_held_records(send_errno(send_error)));
        }
        let Completion::Failed(errno) = self.buffered_data_for_node_net.get().completion() else {
            return None;
        };
        self.buffered_data_for_node_net.with_mut(|b| b.take());
        Some(errno)
    }

    /// Settles the queue ahead of a close that asks for `code`. Returns the code to close with.
    fn settle_queue_for_close(&self, code: uws::CloseCode) -> uws::CloseCode {
        if self.tls_half_waits_to_send_tail() {
            return uws::CloseCode::Failure;
        }
        let flags = self.flags.get();
        if !self.has_unsent_bytes() && !self.buffered_data_for_node_net.get().is_lost() {
            self.discard_queued_writes();
            return code;
        }
        if !flags.contains(Flags::END_AFTER_FLUSH) {
            self.discard_queued_writes();
        } else if !flags.contains(Flags::REJECTED) {
            // `on_close` reports the tail of `end(data)`, and the peer must not take the stream for whole.
            return uws::CloseCode::Failure;
        }
        match code {
            // A graceful TLS close ends with a close_notify, which says that the stream is whole.
            uws::CloseCode::Normal => uws::CloseCode::FastShutdown,
            code => code,
        }
    }

    /// Whether what `write()` handed to the kernel needs a close that waits. Node's `destroy()` loses it over unread input, and so does `net.Socket`'s.
    fn closes_behind_output(&self, code: uws::CloseCode) -> bool {
        let exempt = Flags::BELONGS_TO_NODE_NET | Flags::BYPASS_TLS;
        !SSL && code != uws::CloseCode::Failure
            && !self.flags.get().intersects(exempt)
            && self.has_handlers()
            && self.socket.get().close_would_drop_output()
    }

    /// The `close` handler runs now. The descriptor, and with it the listener's group, stays until the peer has closed too or the wait is over.
    fn close_behind_output(&self) {
        let this = self.ref_guard();
        let socket = self.socket.get();
        self.socket.detach();
        self.detach_h2();
        socket.close_lingering();
        self.keep_if_still_closing(socket);
        if self.closing.get().is_detached() {
            return;
        }
        self.update_flags(|f| f.insert(Flags::CLOSE_REPORTED));
        self.poll_ref.unref(bun_io::js_vm_ctx());
        if !self.closes_silently() {
            let handlers = self.get_handlers();
            let _cell = handlers.keep_cell_alive();
            fold(this.emit_close(&handlers, None));
        }
    }

    pub(crate) fn close_and_detach(&self, code: uws::CloseCode) {
        let socket = self.socket.get();
        let code = self.settle_queue_for_close(code);
        let lingers =
            code == uws::CloseCode::Normal && self.flags.get().contains(Flags::QUEUED_TAIL);
        if !lingers && self.closes_behind_output(code) {
            return self.close_behind_output();
        }

        self.socket.detach();
        self.detach_h2();

        // The kernel is still full of the tail, which a reset for unread input would drop.
        if lingers {
            socket.close_lingering();
        } else {
            socket.close(code);
        }
        self.keep_if_still_closing(socket);
    }

    /// A close can wait for the peer to read or to answer. Keeps that socket for `terminate()`.
    fn keep_if_still_closing(&self, socket: SocketHandler<SSL>) {
        if matches!(socket.socket, uws::InternalSocket::Connected(_)) && !socket.is_closed() {
            // SAFETY: it is open, so `on_close` or `forget_socket_without_close_event` is yet to come.
            self.closing.set(unsafe { uws::SocketCell::new(socket) });
        }
    }

    /// Discard a still-live native socket so this wrapper can be reused for a
    /// fresh connect. `node:net` permits `socket.connect()` on an
    /// already-connected socket; without this the previous `us_socket_t`'s
    /// ext slot keeps pointing at `self` while `do_connect` overwrites
    /// `self.socket`, aliasing two native sockets onto one wrapper. The ext
    /// slot is nulled before closing so the synchronous `on_close` /
    /// `on_connecting_error` dispatch early-returns and no JS callback fires;
    /// the caller must hold an independent +1 across this call. Only
    /// Connected / Connecting are this socket's to drop. False, with nothing changed, while another owner (uWS, a transport, an unfinished close) points at `self`.
    #[must_use]
    pub(crate) fn detach_for_reconnect(&self) -> bool {
        debug_assert!(!self.flags.get().contains(Flags::BYPASS_TLS));
        if self.flags.get().contains(Flags::HELD_BY_SERVER) {
            return false;
        }
        let old = self.socket.get();
        if old.is_detached() {
            return self.closing.get().is_detached();
        }
        let Some(_native_ref) = self.close_without_event(|| {
            Self::leave_ssl_of(old);
            self.forget_socket_without_close_event();
            self.discard_queued_writes();
            self.bytes_read.set(0);
            self.detach_h2();
        }) else {
            return false;
        };
        self.poll_ref.unref(bun_io::js_vm_ctx());
        if self.flags.get().contains(Flags::IS_ACTIVE) {
            self.update_flags(|f| f.remove(Flags::IS_ACTIVE));
            if let Some(h) = self.handlers_opt() {
                if h.mark_inactive() {
                    self.handlers.set(None);
                }
            }
        }
        true
    }

    /// The established `us_socket_t` whose ext slot is this socket's, so that it can move to another group.
    pub(crate) fn own_connected_socket(&self) -> Option<&uws::us_socket_t> {
        let socket = self.socket.get();
        match socket.socket {
            uws::InternalSocket::Connected(s)
                if socket.is_established() && !self.flags.get().contains(Flags::HELD_BY_SERVER) =>
            {
                Some(s)
            }
            _ => None,
        }
    }

    pub(crate) fn mark_inactive(&self) {
        if self.flags.get().contains(Flags::IS_ACTIVE) {
            // we have to close the socket before the socket context is closed
            // otherwise we will get a segfault
            // uSockets will defer freeing the TCP socket until the next tick
            if !self.socket.get().is_closed() {
                self.close_and_detach(uws::CloseCode::Normal);
                // on_close will call mark_inactive again
                return;
            }
            // So will that of a close that waits. Until then the socket is in its listener's group.
            if !self.closing.get().is_detached() {
                return;
            }

            self.update_flags(|f| f.remove(Flags::IS_ACTIVE));
            // Allow the JS wrapper to be GC'd now that the socket is idle.
            // Do this before touching `handlers`: for the last server-side
            // connection on a stopped listener, `mark_inactive` releases the
            // listener's own strong ref.
            self.this_value.downgrade();
            if let Some(handlers) = self.handlers_opt() {
                if handlers.mark_inactive() {
                    // Nothing else is using these handlers. Drop this socket's
                    // reference so a later dispatch sees none rather than a
                    // callback table for a connection that is over.
                    self.handlers.set(None);
                }
            }
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
    }

    pub(crate) fn is_server(&self) -> bool {
        // `handlers` is None on detached sockets and on closed client sockets.
        // JS-callable TLS accessors (`setServername`, `getPeerCertificate`,
        // `getEphemeralKeyInfo`, `setVerifyMode`) consult this on sockets
        // whose connection may already be gone.
        match self.handlers.get() {
            Some(handlers) => handlers.mode.is_server(),
            None => false,
        }
    }

    /// TLS role: `upgradeTLS({ isServer: true })` sockets act as the server
    /// even though their `Handlers` mode is `Client`.
    pub(crate) fn acts_as_tls_server(&self) -> bool {
        self.is_server() || self.flags.get().contains(Flags::TLS_SERVER_ROLE)
    }

    pub(crate) fn on_open(self: RefPtr<Self>) -> JsResult<()> {
        let this_ptr = self.as_ptr();
        let Some(handlers) = self.handlers_opt() else {
            return Ok(());
        };
        log!(
            "onOpen {} {:p} {} {}",
            if self.is_server() { "S" } else { "C" },
            this_ptr,
            self.socket.get().is_detached(),
            self.ref_count.get()
        );
        // Stale if node:net reconnected through this wrapper while it was paused.
        self.update_flags(|f| f.remove(Flags::IS_PAUSED));
        if !self.ref_pollref_on_connect.replace(true) {
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
        if !SSL {
            self.pause_on_connect_once();
        }
        jsc::mark_binding!();

        // Add SNI support for TLS (mongodb and others requires this)
        if SSL {
            if !handlers.on_write_complete().is_empty() {
                self.socket.get().set_splits_short_records(true);
            }
            if let Some(ssl_ptr) = self.socket.get().ssl() {
                // SAFETY: the socket has just opened, and nothing in this block closes it.
                let ssl = unsafe { &*ssl_ptr };
                // BoringSSL's callbacks find this socket through the `SSL`, whichever engine drives it.
                // SAFETY: the transport holds `self` until `on_close`, which takes it back.
                unsafe { tls_socket_functions::ffi::us_ssl_set_bun_socket(ssl, this_ptr.cast()) };
                if boringssl_sys::SSL_is_init_finished(ssl) == 0 {
                    if self.acts_as_tls_server() {
                        // As in Node, a `serverName` handler (the user's SNICallback) replaces the lookup in the addContext() entries.
                        if !handlers.on_server_name().is_empty() {
                            tls_socket_functions::ffi::us_ssl_on_server_name(ssl);
                        }
                        // The static list is read by `us_dispatch_alpn_select`.
                        if !handlers.on_alpn_callback().is_empty() {
                            tls_socket_functions::ffi::us_ssl_on_alpn_offer(ssl);
                        }
                    } else {
                        // Only a client sends a server name. A server's `SSL` must keep the ClientHello's.
                        let host: &[u8] = match (self.server_name.get(), self.connection.get()) {
                            (Some(server_name), _) => server_name.as_ref(),
                            (None, Some(super::listener::UnixOrHost::Host { host, .. })) => {
                                bun_core::ip_address::strip_ipv6_brackets(host.as_ref())
                            }
                            _ => b"",
                        };
                        if !host.is_empty() {
                            ssl.set_servername(&bun_core::ZBox::from_bytes(host));
                        }
                        // Like Node observably does, a rejecting client refuses a bad chain during the handshake (test-tls-close-error).
                        if self.flags.get().contains(Flags::REJECT_UNAUTHORIZED) {
                            self.socket.get().set_inline_reject();
                        }
                        if let Some(protos) = self.protos.get() {
                            ssl.set_alpn_protos(protos);
                        }
                    }
                }
            }
        }

        let global = handlers.global_object;
        // The socket is live whether or not script may run: account for it now.
        let this_value = self.get_this_value(&global);
        self.mark_active();
        // Multiple JS entries below; a worker terminate() raised in one trips
        // assertNoException() in the next.
        if handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running {
            return Ok(());
        }
        let callback = handlers.on_open();
        let handshake_callback = handlers.on_handshake();

        handlers.resolve_promise(this_value)?;

        if SSL {
            // only calls open callback if handshake callback is provided
            // If handshake is provided, open is called on connection open
            // If is not provided, open is called after handshake
            if callback.is_empty() || handshake_callback.is_empty() {
                return Ok(());
            }
        } else {
            if callback.is_empty() {
                return Ok(());
            }
        }

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };
        let result = match callback.call(&global, this_value, &[this_value]) {
            Ok(v) => v,
            Err(err) => global.take_exception(err),
        };

        if let Some(err) = result.to_error() {
            if !self.socket.get().is_closed() {
                log!("Closing due to error");
            } else {
                log!("Already closed");
            }

            let delivered = match handlers.reject_promise(err) {
                Ok(false) => handlers.handler_threw(this_value, err),
                rejected => rejected.map(drop),
            };
            // A socket whose `open` threw is closed whatever delivering that
            // error left pending (`on_close` runs nested; it does not enter JS
            // over a pending termination).
            self.mark_inactive();
            delivered?;
        }
        // Runs the handler's ticks, which call back the writes ahead of the queued one.
        drop(scope);
        if !SSL
            && !global.has_exception()
            && !self.socket.get().is_detached()
            && self.buffered_data_for_node_net.get().len() > 0
        {
            // What the `open` handler queued is sent again at once.
            return self.clone().on_writable();
        }
        Ok(())
    }

    pub(crate) fn get_this_value(self: &RefPtr<Self>, global: &JSGlobalObject) -> JSValue {
        if let Some(value) = self.this_value.try_get() {
            return value;
        }
        if self.this_value.is_finalized() {
            // The JS wrapper was already garbage-collected. Creating a new one
            // here would result in a second `finalize` later.
            return JSValue::UNDEFINED;
        }
        // Hold strong until the socket is closed / marked inactive.
        let value = self.clone().to_js(global, true);
        // The wrapper holds the shared handlers cell in a visited slot, so the
        // callbacks stay reachable from every socket that can still fire them.
        // A detached socket has no handlers left to root.
        if let Some(handlers) = self.handlers.get() {
            Self::handlers_set_cached(value, global, handlers.cell());
        }
        value
    }

    /// `get_this_value`, pinned: a Weak `node:net` handle GC'd mid-connect never fires `on_open`.
    pub(crate) fn this_value_for_connect(self: &RefPtr<Self>, global: &JSGlobalObject) -> JSValue {
        let value = self.get_this_value(global);
        if self.this_value.is_not_empty() {
            self.this_value.upgrade(global);
        }
        value
    }

    /// Points this socket at `handlers` and, when its JS wrapper already
    /// exists (the `node:net` prev-socket reuse paths), stores the new cell in
    /// the wrapper's visited slot. Fresh wrappers get it in
    /// [`get_this_value`](Self::get_this_value).
    pub(crate) fn set_handlers(&self, global: &JSGlobalObject, handlers: Option<Rc<Handlers>>) {
        self.handlers.set(handlers);
        if let (Some(handlers), Some(wrapper)) = (self.handlers.get(), self.this_value.try_get()) {
            Self::handlers_set_cached(wrapper, global, handlers.cell());
        }
    }

    pub(crate) fn on_end(self: RefPtr<Self>) -> JsResult<()> {
        jsc::mark_binding!();
        let Some(handlers) = self.dispatch_handlers() else {
            return Ok(());
        };
        log_event("onEnd", &handlers);
        let callback = handlers.on_end();
        if callback.is_empty() {
            // `on_writable` sends the queued bytes, then closes.
            if self.has_unsent_bytes() {
                self.update_flags(|f| f.insert(Flags::END_AFTER_FLUSH));
                self.close_if_flushed();
                return Ok(());
            }
            self.poll_ref.unref(bun_io::js_vm_ctx());

            // If you don't handle TCP fin, we assume you're done.
            self.mark_inactive();
            return Ok(());
        }

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        let handled =
            handlers.call_with_socket(callback, self.get_this_value(&handlers.global_object));
        // Runs the handler's microtasks first, because one of them may call `end(data)`.
        drop(scope);
        self.end_on_peer_fin();
        handled
    }

    /// Closes an `allowHalfOpen: false` socket after the peer's FIN, once `end(data)`'s queued tail is sent.
    fn end_on_peer_fin(&self) {
        if !self.flags.get().contains(Flags::ENDS_ON_PEER_FIN)
            || !matches!(self.socket.get().socket, uws::InternalSocket::Connected(_))
            || self.socket.get().is_closed()
        {
            return;
        }
        self.update_flags(|f| f.insert(Flags::END_AFTER_FLUSH));
        self.close_if_flushed();
    }

    /// The GC finalizer's own close reports the never-finished handshake, and a finalizer may not inspect other cells mid-sweep.
    fn hears_handshake(&self) -> bool {
        self.has_handlers() && !self.this_value.is_finalized()
    }

    pub(crate) fn on_handshake(
        self: RefPtr<Self>,
        success: i32,
        ssl_error: uws::us_bun_verify_error_t,
    ) -> JsResult<()> {
        jsc::mark_binding!();
        if !self.hears_handshake() {
            return Ok(());
        }
        let handlers = self.get_handlers();
        let first_report = !self.flags.get().contains(Flags::HANDSHAKE_COMPLETE);
        self.update_flags(|f| f.insert(Flags::HANDSHAKE_COMPLETE));
        log!(
            "onHandshake {} ({})",
            if handlers.mode == super::SocketMode::Server {
                "S"
            } else {
                "C"
            },
            success
        );

        let mut authorized = success == 1;
        let mut hostname_mismatch = false;
        let mut hostname_mismatch_message: Option<Box<[u8]>> = None;
        // `server_identity` failed the handshake: the verdict and error of the check below.
        let rejected_in_handshake = SSL
            && success == 0
            && ssl_error.error_no == uws::us_bun_verify_error_t::HOSTNAME_MISMATCH;

        let flags = self.flags.get();
        if SSL
            && (authorized || rejected_in_handshake)
            && !flags.contains(Flags::DEFERS_SERVER_IDENTITY)
            && !self.acts_as_tls_server()
        {
            // SAFETY: the socket that reports its handshake is open, and this block only reads certificates.
            if let Some(ssl) = unsafe { self.socket.get().ssl_mut() } {
                let hostname = self.server_identity_hostname();
                if rejected_in_handshake || !uws::check_server_identity(ssl, hostname) {
                    authorized = false;
                    hostname_mismatch = true;
                    hostname_mismatch_message = Some(
                        bun_boringssl::server_identity_mismatch_message(ssl, hostname)
                            .into_bytes()
                            .into_boxed_slice(),
                    );
                }
            }
        }

        let verify_failed = SSL && ssl_error.error_no != 0 && !rejected_in_handshake;

        self.verify_error.set(if verify_failed {
            Some(StoredVerifyError {
                code: Box::from(ssl_error.code_bytes()),
                reason: Box::from(ssl_error.reason_bytes()),
            })
        } else {
            hostname_mismatch_message.map(|message| StoredVerifyError {
                code: Box::from(&b"ERR_TLS_CERT_ALTNAME_INVALID"[..]),
                reason: message,
            })
        });

        // node:tls closes its own sockets, and nothing marks the ones its servers accept.
        let failed_native_client = SSL
            && success == 0
            && !flags.contains(Flags::DEFERS_SERVER_IDENTITY)
            && !self.acts_as_tls_server();
        // Deliberately independent of `success`: the inline-reject path
        // dispatches with success=0 after suppressing the client Finished, and
        // REJECTED must still be set there or the write-refusal guards are
        // bypassed for the exact peer the policy is rejecting (a failed
        // handshake never has a usable transport, so fail closed on every
        // failure flavor).
        let reject_unauthorized = flags.contains(Flags::REJECT_UNAUTHORIZED)
            && (verify_failed || failed_native_client || hostname_mismatch);
        // A handshake that failed outright (success == 0 with no policy
        // verdict: protocol error, peer alert, EOF mid-handshake) never has a
        // usable transport either — node destroys the underlying socket before
        // user code can write again. Cover that flavor too, so the shared-fd
        // twin of an `upgradeTLS` pair cannot push plaintext through its
        // BYPASS_TLS write path in the window before JS tears the pair down.
        let transport_unusable = reject_unauthorized || (SSL && success == 0);

        // `REJECTED` is set before the callback runs so no write path can
        // deliver application data to a peer that is about to be rejected —
        // including the raw twin of an `upgradeTLS` pair, which shares the fd.
        self.update_flags(|f| f.set(Flags::AUTHORIZED, authorized && !verify_failed));
        if transport_unusable {
            self.update_flags(|f| f.insert(Flags::REJECTED));
            if let Some(twin) = self.twin.cloned() {
                twin.update_flags(|f| f.insert(Flags::REJECTED));
            }
        } else if SSL {
            self.pause_on_connect_once();
        }

        enum Handler {
            Handshake,
            Open,
            Error,
        }
        let mut callback = handlers.on_handshake();
        let mut handler = Handler::Handshake;

        if handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running {
            // `on_close` is single-JS-entry, so the native close it routes
            // through here just takes the trap and returns.
            if reject_unauthorized {
                self.reject_unauthorized_connection();
            }
            return Ok(());
        }

        // A TLS error on the established session. With no `error` handler it stays silent: the peer chose it.
        if !first_report && success == 0 {
            callback = handlers.on_error();
            handler = Handler::Error;
        }

        // Use open callback when handshake is not provided
        if callback.is_empty() {
            if first_report {
                callback = handlers.on_open();
            }
            if callback.is_empty() {
                if reject_unauthorized {
                    self.reject_unauthorized_connection();
                }
                return Ok(());
            }
            handler = Handler::Open;
        }

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let _cell = handlers.keep_cell_alive();
        let defers_write_complete = first_report && !handlers.on_write_complete().is_empty();
        if defers_write_complete {
            self.update_flags(|f| f.insert(Flags::IN_ON_HANDSHAKE));
        }

        let result: JSValue = match handler {
            // `call_error_handler` below takes it.
            Handler::Error => super::uws_jsc::verify_error_to_js(&ssl_error, &global),
            // open callback only have 1 parameters and its the socket
            // you should use getAuthorizationError and authorized getter to get those values in this case
            Handler::Open => {
                let result = match callback.call(&global, this_value, &[this_value]) {
                    Ok(v) => v,
                    Err(err) => global.take_exception(err),
                };

                // only call onOpen once for clients
                if handlers.mode != super::SocketMode::Server {
                    // clean onOpen callback so only called in the first handshake and not in every renegotiation
                    // on servers this would require a different approach but it's not needed because our servers will not call handshake multiple times
                    // servers don't support renegotiation
                    handlers.clear_on_open();
                }
                result
            }
            Handler::Handshake => {
                // call handhsake callback with authorized and authorization error if has one
                let authorization_error: JSValue =
                    if ssl_error.error_no == 0 || rejected_in_handshake {
                        if hostname_mismatch {
                            self.stored_verify_error_to_js(&global)
                                .unwrap_or(JSValue::NULL)
                        } else {
                            JSValue::NULL
                        }
                    } else {
                        super::uws_jsc::verify_error_to_js(&ssl_error, &global)
                    };

                match callback.call(
                    &global,
                    this_value,
                    &[this_value, JSValue::from(authorized), authorization_error],
                ) {
                    Ok(v) => v,
                    Err(err) => global.take_exception(err),
                }
            }
        };

        let handled = match result.to_error() {
            Some(err_value) if matches!(handler, Handler::Error) => {
                handlers.call_error_handler(this_value, &[this_value, err_value])
            }
            Some(err_value) => handlers.handler_threw(this_value, err_value),
            None => Ok(()),
        };
        drop(scope);
        if defers_write_complete {
            while self.flags.get().contains(Flags::WRITE_COMPLETE_PENDING) {
                self.update_flags(|f| f.remove(Flags::WRITE_COMPLETE_PENDING));
                handlers.call_write_complete(this_value, 0);
            }
            self.update_flags(|f| f.remove(Flags::IN_ON_HANDSHAKE));
        }
        // Fail closed: an unauthorized connection is rejected whatever happened
        // in the handlers.
        if reject_unauthorized {
            self.reject_unauthorized_connection();
        }
        handled
    }

    /// Stamps the resolved client `rejectUnauthorized` policy on a fresh or
    /// reused (reconnect) wrapper, clearing any previous handshake verdict.
    pub(crate) fn reset_client_tls_flags(&self, reject_unauthorized: bool) {
        self.verify_error.set(None);
        self.update_flags(|f| {
            f.remove(Flags::HANDSHAKE_COMPLETE | Flags::AUTHORIZED | Flags::REJECTED);
            f.set(Flags::REJECT_UNAUTHORIZED, reject_unauthorized);
        });
    }

    /// The name `on_handshake` requires the server's certificate to carry.
    fn server_identity_hostname(&self) -> &[u8] {
        match self.server_name.get() {
            Some(server_name) if !server_name.is_empty() => &server_name[..],
            _ => match self.connection.get() {
                Some(super::listener::UnixOrHost::Host { host, .. }) if !host.is_empty() => {
                    bun_core::ip_address::strip_ipv6_brackets(host)
                }
                _ => b"localhost",
            },
        }
    }

    /// `on_handshake`'s native name check, asked inside the handshake. node:tls is left out: its JS check decides.
    pub(crate) fn server_identity(
        &self,
        ssl: &mut boringssl_sys::SSL,
    ) -> bun_boringssl::ServerIdentity {
        let flags = self.flags.get();
        let enforced = !self.acts_as_tls_server()
            && flags.contains(Flags::REJECT_UNAUTHORIZED)
            && !flags.contains(Flags::DEFERS_SERVER_IDENTITY);
        bun_boringssl::server_identity(ssl, enforced.then(|| self.server_identity_hostname()))
    }

    /// Callers hold `on_handshake`'s ref, which outlives the
    /// synchronous `on_close` dispatch of this close.
    fn reject_unauthorized_connection(&self) {
        let socket = self.socket.get();
        if socket.is_detached() || socket.is_closed() {
            return;
        }
        self.close_and_detach(uws::CloseCode::FastShutdown);
    }

    /// The JS `Buffer` for an `on_session`/`on_keylog` payload. The
    /// `session_buffer` fault rule simulates the allocation throwing: that
    /// failure needs JSC heap exhaustion, so it is unreachable from a test
    /// without injection.
    fn create_dispatch_buffer(global: &JSGlobalObject, bytes: &[u8]) -> JsResult<JSValue> {
        #[cfg(socket_fault_injection)]
        if bun_uws_sys::fault_inject::fails(bun_uws_sys::fault_inject::SESSION_BUFFER) {
            return Err(global.throw_out_of_memory());
        }
        jsc::ArrayBuffer::create_buffer(global, bytes)
    }

    /// A new resumable TLS session arrived (the peer's NewSessionTicket was
    /// processed during an earlier `SSL_read`). Hands the serialized session
    /// to the JS `session` handler, mirroring Node's `onnewsession` callback.
    /// Dispatched from `ssl_flush_pending_session()` after the SSL stack has
    /// unwound, so the JS handler may safely destroy the socket.
    pub(crate) fn on_session(self: RefPtr<Self>, session: &[u8]) -> JsResult<()> {
        jsc::mark_binding!();
        let Some(handlers) = self.dispatch_handlers() else {
            return Ok(());
        };
        if handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running {
            return Ok(());
        }
        let callback = handlers.on_session();
        if callback.is_empty() {
            return Ok(());
        }
        let _scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };
        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let buffer = Self::create_dispatch_buffer(&global, session)?;
        let result = match callback.call(&global, this_value, &[this_value, buffer]) {
            Ok(v) => v,
            Err(err) => global.take_exception(err),
        };
        if let Some(err_value) = result.to_error() {
            handlers.handler_threw(this_value, err_value)?;
        }
        Ok(())
    }

    /// Whether anything listens.
    pub(crate) fn on_keylog(self: RefPtr<Self>, line: &[u8]) -> JsResult<bool> {
        jsc::mark_binding!();
        let Some(handlers) = self.dispatch_handlers() else {
            return Ok(false);
        };
        if handlers.vm.script_execution_status() != jsc::ScriptExecutionStatus::Running {
            return Ok(false);
        }
        let callback = handlers.on_keylog();
        if callback.is_empty() {
            return Ok(false);
        }
        let _scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };
        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let buffer = Self::create_dispatch_buffer(&global, line)?;
        let result = match callback.call(&global, this_value, &[this_value, buffer]) {
            Ok(v) => v,
            Err(err) => global.take_exception(err),
        };
        if let Some(err_value) = result.to_error() {
            handlers.handler_threw(this_value, err_value)?;
        }
        Ok(!result.is_null())
    }

    /// `self` is the ref the closed transport held. It is detached from `socket`.
    pub(crate) fn on_close(
        self: RefPtr<Self>,
        socket: SocketHandler<SSL>,
        err: c_int,
    ) -> JsResult<()> {
        jsc::mark_binding!();
        Self::leave_ssl_of(socket);
        // A late close on a socket that already released its Handlers through
        // a path that did not route back through this dispatch - e.g. a
        // JS-side destroy on a TLS socket driven by an upgraded duplex. There
        // is nothing to dispatch to. mark_inactive is not needed: handlers being
        // null means the previous teardown already ran it.
        self.closing.detach();
        if !self.has_handlers() {
            self.detach_h2();
            // The raw twin of `upgradeTLS` gets its close only from here, as below.
            if let Some(raw) = self.twin.take() {
                fold(raw.on_close(socket, err));
            }
            return Ok(());
        }
        let handlers = self.get_handlers();
        let _cell = handlers.keep_cell_alive();
        log_event("onClose", &handlers);
        // Like Node, an http2 session reports a failed read, not a send that the kernel rejected.
        let err = if SSL && self.h2.is_some() && socket.rejected_send_error() != 0 {
            0
        } else {
            err
        };
        self.detach_h2();
        // A write whose send failed ends with that error, ahead of `close`. Any other queued write is canceled.
        let send_error = if err > 2 {
            socket.rejected_send_error()
        } else {
            0
        };
        let failed_write = self.take_failed_write(send_error);
        let reset = self.buffered_data_for_node_net.get().completion() == Completion::Reset;
        // node:net hears of it through the write's own callback.
        let lost_tail = self.flags.get().contains(Flags::END_AFTER_FLUSH)
            && self.has_unsent_bytes()
            && handlers.on_write_complete().is_empty();
        self.discard_queued_writes();
        // Declared first so it drops last: ticks drain ahead of the teardown.
        let _cleanup = CloseTeardown {
            socket: &self,
            entered: &handlers,
        };
        // The upgradeTLS raw twin shares the same us_socket_t so it never
        // gets its own dispatch — fire its (pre-upgrade) close handler
        // here, then retire it. `raw.twin == None` so this doesn't recurse.
        let _pair_scope = self.twin.take().map(|raw| {
            // No tick checkpoint between the twin's close handler and this socket's own.
            let scope = handlers.vm.enter_event_loop_scope();
            // This frame is the twin's trampoline for
            // the event, so what its handlers left pending is folded here and
            // this socket's own close proceeds regardless.
            fold(raw.on_close(socket, err));
            scope
        });

        let was_reported = self.flags.get().contains(Flags::CLOSE_REPORTED);
        self.update_flags(|f| f.remove(Flags::CLOSE_REPORTED));
        if was_reported || self.closes_silently() {
            return Ok(());
        }

        self.poll_ref.unref(bun_io::js_vm_ctx());

        if let Some(errno) = failed_write {
            let this_value = self.get_this_value(&handlers.global_object);
            handlers.call_write_complete(this_value, uv_status(errno));
        }

        // `err` is overloaded: when WE closed the socket it's a libus
        // CloseCode enum (0=clean, 1=failure/RST, 2=fast-shutdown); when the
        // close was driven by a recv() failure or a poll error (loop.c's
        // EPOLLERR/EV_ERROR branch, which reports SO_ERROR) it's the actual
        // error code. Neither producer can yield EPERM(1)/ENOENT(2) — recv
        // never returns them and the poll-error branch clamps them away — so
        // values >2 are real read errors and 0/1/2 are self-initiated closes
        // that must not surface as a JS read error (matching Node's
        // onStreamRead, which only sees errors that came from uv_read_cb).
        let error = match failed_write {
            Some(errno) => Some(sys::Error::new(errno, sys::Tag::write)),
            None if reset => Some(sys::Error::new(
                sys::SystemErrno::ECONNRESET,
                sys::Tag::read,
            )),
            None if err > 2 => Some(read_error_from_close_code(err)),
            None if lost_tail => Some(sys::Error::new(
                sys::SystemErrno::ECANCELED,
                sys::Tag::write,
            )),
            None => None,
        };
        self.emit_close(&handlers, error)
    }

    /// Calls the `close` handler.
    fn emit_close(
        self: &RefPtr<Self>,
        handlers: &Rc<Handlers>,
        error: Option<sys::Error>,
    ) -> JsResult<()> {
        let callback = handlers.on_close();

        if callback.is_empty() {
            return Ok(());
        }

        // Reached by a nested dispatch (a close from on_open's error branch,
        // a rejected handshake) while the handler
        // above is unwinding with a termination pending: it belongs to that
        // frame, so this dispatch neither enters JS over it nor claims it.
        if handlers.global_object.has_exception() {
            return Ok(());
        }

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let _scope = ScopeExit {
            socket: self,
            scope: Some(handlers.enter()),
        };

        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let js_error = error.map_or(JSValue::UNDEFINED, |error| {
            <sys::Error as jsc::SysErrorJsc>::to_js(&error, &global)
        });

        if let Err(e) = callback.call(&global, this_value, &[this_value, js_error]) {
            handlers.handler_threw(this_value, global.take_error(e))?;
        }
        Ok(())
    }

    pub(crate) fn on_data(self: RefPtr<Self>, data: &[u8]) -> JsResult<()> {
        if !self.begin_read(data) {
            return Ok(());
        }
        let Some(h2) = self.h2() else {
            return self.emit_data(data);
        };
        h2.on_native_read(data)
    }

    /// `false`: a late event, see [`Self::begin_drain`].
    fn begin_read(&self, data: &[u8]) -> bool {
        jsc::mark_binding!();
        if !self.has_handlers() {
            return false;
        }
        // As in the write paths.
        if SSL && self.flags.get().contains(Flags::REJECTED) {
            return false;
        }
        self.bytes_read
            .set(self.bytes_read.get() + data.len() as u64);
        true
    }

    fn read_to_js(
        &self,
        global: &JSGlobalObject,
        binary_type: jsc::BinaryType,
        data: &[u8],
    ) -> JsResult<JSValue> {
        unsafe extern "C" {
            fn JSBuffer__refill(
                global: &JSGlobalObject,
                spare: JSValue,
                bytes: *const u8,
                length: usize,
            ) -> JSValue;
        }
        let spare = self.spare_read_buffer.take().get();
        if let (Some(spare), jsc::BinaryType::Buffer) = (spare, binary_type) {
            // SAFETY: it reads `data.len()` bytes.
            let refill = || unsafe { JSBuffer__refill(global, spare, data.as_ptr(), data.len()) };
            let buffer = jsc::call_zero_is_throw(global, refill)?;
            if !buffer.is_undefined() {
                return Ok(buffer);
            }
        }
        binary_type.to_js(data, global)
    }

    fn emit_data(self: RefPtr<Self>, data: &[u8]) -> JsResult<()> {
        let handlers = self.get_handlers();
        log!(
            "onData {} ({})",
            if handlers.mode == super::SocketMode::Server {
                "S"
            } else {
                "C"
            },
            data.len()
        );

        let callback = handlers.on_data();
        if callback.is_empty() || self.this_value.is_finalized() {
            return Ok(());
        }

        let global = handlers.global_object;
        let this_value = self.get_this_value(&global);
        let output_value = match self.read_to_js(&global, handlers.binary_type.get(), data) {
            Ok(v) => v,
            Err(err) => {
                return self.handle_error(global.take_error(err));
            }
        };

        // the handlers must be kept alive for the duration of the function call
        // that way if we need to call the error handler, we can
        let _scope = ScopeExit {
            socket: &self,
            scope: Some(handlers.enter()),
        };

        // const encoding = handlers.encoding;
        if let Err(err) = callback.call(&global, this_value, &[this_value, output_value]) {
            handlers.handler_threw(this_value, global.take_error(err))?;
        }
        Ok(())
    }

    pub(crate) fn get_listener<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        let Some(handlers) = self.handlers.get() else {
            return JsLocal::UNDEFINED;
        };

        if handlers.mode != super::SocketMode::Server || self.socket.get().is_detached() {
            return JsLocal::UNDEFINED;
        }

        let Some(listener) = handlers.listener() else {
            return JsLocal::UNDEFINED;
        };
        match listener.this_value.try_get() {
            Some(listener) => JsLocal::new(heap, listener),
            None => JsLocal::UNDEFINED,
        }
    }

    pub(crate) fn get_ready_state(&self) -> i32 {
        let socket = self.socket.get();
        if socket.is_detached() {
            -1
        } else if socket.is_closed() {
            0
        } else if socket.is_established() {
            1
        } else if socket.is_shutdown() {
            -2
        } else {
            2
        }
    }

    pub(crate) fn get_authorized(&self) -> bool {
        log!("getAuthorized()");
        self.flags.get().contains(Flags::AUTHORIZED)
    }

    pub(crate) fn timeout(&self, cx: &mut JsScope<'_>, seconds: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        if self.socket.get().is_detached() {
            return Ok(());
        }
        let Ok(seconds) = c_uint::try_from(seconds.to_js().coerce::<i32>(global)?) else {
            return Err(global.throw(format_args!("Timeout must be a positive integer")));
        };
        log!("timeout({})", seconds);

        self.timeout_seconds.set(seconds);
        self.socket.get().set_timeout(seconds);

        Ok(())
    }

    fn stored_verify_error_to_js(&self, global: &JSGlobalObject) -> Option<JSValue> {
        self.verify_error.get().as_ref().map(|stored| {
            let err = SystemError {
                code: BunString::clone_utf8(&stored.code),
                message: BunString::clone_utf8(&stored.reason),
                ..Default::default()
            };
            err.to_error_instance(global)
        })
    }

    pub(crate) fn get_authorization_error(&self, cx: &mut JsScope<'_>) -> JSValue {
        let global = cx.global();

        let socket = self.socket.get();
        if socket.is_detached() {
            // The verdict must survive the forced close.
            return self
                .stored_verify_error_to_js(global)
                .unwrap_or(JSValue::NULL);
        }

        // this error can change if called in different stages of hanshake
        // is very usefull to have this feature depending on the user workflow
        let ssl_error = socket.get_verify_error();
        // `on_handshake` stores the name verdict, with its full message, for the in-handshake check too.
        if ssl_error.error_no == 0
            || ssl_error.error_no == uws::us_bun_verify_error_t::HOSTNAME_MISMATCH
        {
            if let Some(stored) = self.stored_verify_error_to_js(global) {
                return stored;
            }
            if ssl_error.error_no == 0 {
                return JSValue::NULL;
            }
        } else if self.flags.get().contains(Flags::HANDSHAKE_COMPLETE) && socket.is_shutdown() {
            // What `on_handshake` reported stands.
            return self
                .stored_verify_error_to_js(global)
                .unwrap_or(JSValue::NULL);
        }

        let code: &[u8] = ssl_error.code_bytes();
        let reason: &[u8] = ssl_error.reason_bytes();

        let fallback = SystemError {
            code: BunString::clone_utf8(code),
            message: BunString::clone_utf8(reason),
            ..Default::default()
        };

        fallback.to_error_instance(global)
    }

    pub(crate) fn write(
        &self,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        byte_offset: JsLocal<'_>,
        byte_length: JsLocal<'_>,
        encoding: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();

        if self.socket.get().is_detached() {
            return Ok(JSValue::js_number_from_int32(-1));
        }

        let result = self.write_or_end::<false>(
            global,
            data.to_js(),
            byte_offset.to_js(),
            byte_length.to_js(),
            encoding.to_js(),
            false,
        );
        Ok(match result {
            WriteResult::Fail => return Err(jsc::JsError::Thrown),
            WriteResult::SendFailed(_) | WriteResult::OutOfMemory => {
                JSValue::js_number_from_int32(-1)
            }
            WriteResult::Success { wrote, .. } => JSValue::js_number(wrote as f64),
        })
    }

    pub(crate) fn get_local_family(&self, cx: &mut JsScope<'_>) -> JSValue {
        let mut buf = [0u8; 64];
        ip_family_to_js(cx.global(), self.socket.get().local_address(&mut buf))
    }

    pub(crate) fn get_local_address(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let mut buf = [0u8; 64];
        ip_address_to_js(cx.global(), self.socket.get().local_address(&mut buf))
    }

    pub(crate) fn get_local_port(&self) -> Option<u16> {
        self.socket.get().local_port()
    }

    pub(crate) fn get_remote_family(&self, cx: &mut JsScope<'_>) -> JSValue {
        let mut buf = [0u8; 64];
        ip_family_to_js(cx.global(), self.socket.get().remote_address(&mut buf))
    }

    pub(crate) fn get_remote_address(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let mut buf = [0u8; 64];
        ip_address_to_js(cx.global(), self.socket.get().remote_address(&mut buf))
    }

    pub(crate) fn get_remote_port(&self) -> Option<u16> {
        self.socket.get().remote_port()
    }

    /// `bytesWritten` counts a write when the socket accepts it, as in Node.
    #[inline]
    fn count_written(&self, bytes: usize) {
        self.bytes_written
            .set(self.bytes_written.get() + bytes as u64);
    }

    /// Vectored raw write for plain-TCP sockets: all chunks reach the fd in one
    /// writev. Callers guarantee this socket has no TLS layer (raw writes bypass
    /// SSL framing).
    pub(crate) fn write_vectored_raw(&self, iov: &[bun_uws_sys::UsIoVec<'_>]) -> i32 {
        if !self.takes_writes() {
            return -1;
        }
        if self.buffered_data_for_node_net.get().is_pending() {
            return 0;
        }
        let res = self.socket.get().raw_writev(iov);
        self.count_written(usize::lossless_from(res.max(0).unsigned_abs()));
        res
    }

    /// Returns true if a write refused with would-block can still go out after a writable event.
    pub(crate) fn write_side_open(&self) -> bool {
        let socket = self.socket.get();
        socket.is_established()
            && !socket.is_shutdown()
            && !socket.is_closed()
            && !(SSL && self.flags.get().contains(Flags::REJECTED))
    }

    /// Asked once per write, where it enters. uSockets answers 0 to a write on such a socket, like for a full one.
    fn takes_writes(&self) -> bool {
        let socket = self.socket.get();
        !socket.is_shutdown()
            && !socket.is_closed()
            // The program ended it, and the TLS layer still sends what it holds.
            && self.closing.get().is_detached()
            && !(SSL && self.flags.get().contains(Flags::REJECTED))
    }

    /// One send of at most `i32::MAX` bytes. Returns what the socket took, or the errno of a send that failed for good.
    fn try_send(&self, buffer: &[u8]) -> Result<usize, c_int> {
        let socket = self.socket.get();
        let buffer = &buffer[..buffer.len().min(i32::MAX as usize)];
        // The raw half of an `upgradeTLS` pair shares the TLS half's us_socket_t, where `write_check_error` would encrypt.
        let (res, fatal_errno) = if self.flags.get().contains(Flags::BYPASS_TLS) {
            (socket.raw_write(buffer), 0)
        } else {
            socket.write_check_error(buffer)
        };
        log!("write({}) = {}", buffer.len(), res);
        match fatal_errno {
            0 => Ok(usize::lossless_from(res.max(0).unsigned_abs())),
            errno => Err(errno),
        }
    }

    /// An unbuffered write: the caller keeps what the socket didn't take.
    fn send_unbuffered(&self, buffer: &[u8]) -> Result<usize, c_int> {
        self.try_send(buffer)
            .inspect(|sent| self.count_written(*sent))
    }

    /// The http2 parser's write. Returns -1 if the socket takes no writes, and less if the send failed for good.
    pub(crate) fn write_maybe_corked(&self, buffer: &[u8]) -> i32 {
        if !self.takes_writes() {
            return -1;
        }
        // Its bytes wait behind the socket's own.
        if self.buffered_data_for_node_net.get().is_pending() {
            return 0;
        }
        match self.send_unbuffered(buffer) {
            Ok(sent) => i32::try_from(sent).expect("int cast"),
            Err(_) => i32::MIN,
        }
    }

    /// Sends `bytes` until the socket refuses some. Returns what it took, and the errno of a send that failed for good.
    fn send(&self, mut bytes: &[u8]) -> (usize, c_int) {
        let mut sent: usize = 0;
        loop {
            let wrote = match self.try_send(bytes) {
                Ok(wrote) => wrote,
                Err(errno) => return (sent, errno),
            };
            sent += wrote;
            bytes = &bytes[wrote..];
            // Only a whole `i32::MAX` slice leaves more to send without the socket having refused anything.
            if wrote < i32::MAX as usize || bytes.is_empty() {
                return (sent, 0);
            }
        }
    }

    /// Sends the queue. Returns the errno of a send that failed for good, which drops the queue.
    fn send_queue(&self, record: fn(&mut PendingWrites, sys::SystemErrno)) -> c_int {
        let (sent, fatal_errno) = self.send_queued(|bytes| self.send(bytes));
        if fatal_errno != 0 {
            self.fail_queued_writes(fatal_errno, record);
            return fatal_errno;
        }
        self.buffered_data_for_node_net
            .with_mut(|b| b.consume(sent));
        if self.socket.get().is_detached() {
            self.discard_queued_writes();
        }
        0
    }

    /// node:net's write. `true`: sent. `false`: queued, and `writeComplete` follows. A negative errno: refused, nothing follows.
    /// With the encoding `"buffers"`, `data` is an array of them.
    pub(crate) fn write_buffered(
        &self,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        encoding: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let (false, Some(handlers)) = (self.socket.get().is_detached(), self.handlers_opt()) else {
            let errno = if cfg!(windows) {
                sys::SystemErrno::EPIPE
            } else {
                sys::SystemErrno::EBADF
            };
            return Ok(JSValue::js_number_from_int32(uv_status(errno)));
        };

        // A Duplex transport's `write()` runs JS, which can close this socket.
        let _cell = handlers.keep_cell_alive();
        let result = if data.to_js().is_array()
            && encoding.to_js().is_string_literal()
            && encoding.to_js().to_bun_string(global)?.eq_ascii(b"buffers")
        {
            self.write_joined(global, data.to_js())?
        } else if let Some(text) = long_latin1_text(global, data.to_js(), encoding.to_js())? {
            self.write_in_turn(text.latin1())
        } else if self.buffered_data_for_node_net.get().len() != 0 {
            self.write_behind_queue(global, data.to_js(), encoding.to_js())
        } else if !self.has_unsent_bytes()
            && let Some(buffer) = data.to_js().as_array_buffer(global)
        {
            self.write_bytes::<false>(buffer.byte_slice(), true)
        } else {
            self.write_or_end::<false>(
                global,
                data.to_js(),
                JSValue::UNDEFINED,
                JSValue::UNDEFINED,
                encoding.to_js(),
                true,
            )
        };
        let (wrote, total) = match result {
            WriteResult::Fail => return Err(jsc::JsError::Thrown),
            WriteResult::SendFailed(send_error) if !SSL => {
                let status = uv_status(send_errno(send_error));
                return Ok(JSValue::js_number_from_int32(status));
            }
            WriteResult::SendFailed(send_error) => {
                // A TLS write never fails in the same call, as in Node.
                self.fail_queued_writes(send_error, PendingWrites::fail);
                return Ok(JSValue::FALSE);
            }
            WriteResult::OutOfMemory => {
                let status = uv_status(sys::SystemErrno::ENOMEM);
                return Ok(JSValue::js_number_from_int32(status));
            }
            WriteResult::Success { wrote, total } => (wrote, total),
        };
        if wrote.max(0).unsigned_abs() == total && !self.holds_unsent_tls_records() {
            if self.flags.get().contains(Flags::IN_ON_HANDSHAKE)
                && !matches!(self.socket.get().socket, uws::InternalSocket::UwsHttp(_))
            {
                self.update_flags(|f| f.insert(Flags::WRITE_COMPLETE_PENDING));
                return Ok(JSValue::FALSE);
            }
            return Ok(JSValue::TRUE);
        }
        if self.socket.get().is_detached() {
            self.buffered_data_for_node_net.with_mut(|b| b.take());
            let canceled = uv_status(sys::SystemErrno::ECANCELED);
            self.complete_write_later(&handlers, Some(canceled));
        } else {
            self.buffered_data_for_node_net
                .with_mut(|b| b.owe_completion());
        }
        Ok(JSValue::FALSE)
    }

    /// The write stays pending until the writable event that follows. The raw twin of an `upgradeTLS` pair gets none.
    fn holds_unsent_tls_records(&self) -> bool {
        let uws_buffers = matches!(self.socket.get().socket, uws::InternalSocket::UwsHttp(_));
        (uws_buffers || (SSL && !self.flags.get().contains(Flags::BYPASS_TLS)))
            && self.socket.get().ssl_spill_pending()
    }

    /// `$write` while earlier bytes are still queued.
    fn write_behind_queue(
        &self,
        global: &JSGlobalObject,
        data_value: JSValue,
        encoding_value: JSValue,
    ) -> WriteResult {
        let buffer: StringOrBuffer = if data_value.is_undefined() {
            StringOrBuffer::EMPTY
        } else {
            match StringOrBuffer::from_js_with_encoding_value_allow_string_object(
                global,
                data_value,
                encoding_value,
                StringObjects::Allow,
            ) {
                Ok(Some(b)) => b,
                Ok(None) => {
                    if !global.has_exception() {
                        let _ = global.throw_invalid_argument_type_value(
                            b"data",
                            b"string, buffer, or blob",
                            data_value,
                        );
                    }
                    return WriteResult::Fail;
                }
                Err(_) => return WriteResult::Fail,
            }
        };
        self.write_bytes_behind_queue(buffer.slice())
    }

    /// Unlike the result of `Buffer.concat()`, the copy is freed at once and brings no collection nearer.
    fn write_joined(&self, global: &JSGlobalObject, buffers: JSValue) -> JsResult<WriteResult> {
        let bytes_of = |value: JSValue| {
            (value.as_array_buffer(global))
                .ok_or_else(|| global.throw_invalid_argument_type_value(b"data", b"buffer", value))
        };
        let mut total: usize = 0;
        let mut values = buffers.array_iterator(global)?;
        while let Some(value) = values.next()? {
            total = total.saturating_add(bytes_of(value)?.byte_len);
        }
        let mut joined = Vec::new();
        if joined.try_reserve_exact(total).is_err() {
            return Ok(WriteResult::OutOfMemory);
        }
        let mut values = buffers.array_iterator(global)?;
        while let Some(value) = values.next()? {
            joined.extend_from_slice(bytes_of(value)?.byte_slice());
        }
        Ok(self.write_in_turn(&joined))
    }

    fn write_in_turn(&self, bytes: &[u8]) -> WriteResult {
        if self.buffered_data_for_node_net.get().len() != 0 {
            self.write_bytes_behind_queue(bytes)
        } else if self.has_unsent_bytes() {
            WriteResult::Success {
                wrote: -1,
                total: 0,
            }
        } else {
            self.write_bytes::<false>(bytes, true)
        }
    }

    fn write_bytes_behind_queue(&self, bytes: &[u8]) -> WriteResult {
        let total = bytes.len() + self.buffered_data_for_node_net.get().len();
        if !self.takes_writes() {
            return WriteResult::Success { wrote: -1, total };
        }
        if (self.buffered_data_for_node_net)
            .with_mut(|b| b.append_slice(bytes))
            .is_err()
        {
            return WriteResult::OutOfMemory;
        }
        self.count_written(bytes.len());
        let fatal_errno = self.send_queue(PendingWrites::fail);
        if fatal_errno != 0 {
            return WriteResult::SendFailed(fatal_errno);
        }
        if self.socket.get().is_detached() {
            return WriteResult::Success { wrote: -1, total };
        }
        let left = self.buffered_data_for_node_net.get().len();
        WriteResult::Success {
            wrote: isize::try_from(total - left).expect("int cast"),
            total,
        }
    }

    fn write_or_end<const IS_END: bool>(
        &self,
        global: &JSGlobalObject,
        data: JSValue,
        byte_offset: JSValue,
        byte_length: JSValue,
        encoding: JSValue,
        buffer_unwritten_data: bool,
    ) -> WriteResult {
        if data.is_undefined() {
            if IS_END {
                self.update_flags(|f| f.insert(Flags::END_AFTER_FLUSH));
            }
            log!("writeOrEnd undefined");
            return WriteResult::Success { wrote: 0, total: 0 };
        }

        // `end(data)` left a tail, which is the last thing the peer gets.
        if self.has_unsent_bytes() {
            return WriteResult::Success {
                wrote: -1,
                total: 0,
            };
        }
        let (offset_value, length_value, encoding_value) = if byte_length.is_string() {
            (byte_offset, JSValue::UNDEFINED, byte_length)
        } else if byte_offset.is_string() {
            (JSValue::UNDEFINED, byte_length, byte_offset)
        } else {
            (byte_offset, byte_length, encoding)
        };

        if !encoding_value.is_undefined()
            && (!offset_value.is_undefined() || !length_value.is_undefined())
        {
            let _ = global.throw_todo(b"Support encoding with offset and length altogether. Only either encoding or offset, length is supported, but not both combinations yet.");
            return WriteResult::Fail;
        }

        let buffer = match BlobOrStringOrBuffer::from_js_with_encoding_value_allow_request_response(
            global,
            data,
            encoding_value,
            true,
        ) {
            Ok(Some(b)) => b,
            Ok(None) => {
                if !global.has_exception() {
                    let _ = global.throw_invalid_argument_type_value(
                        b"data",
                        b"string, buffer, or blob",
                        data,
                    );
                }
                return WriteResult::Fail;
            }
            Err(_) => return WriteResult::Fail,
        };
        // `buffer` Drop frees.
        if matches!(&buffer, BlobOrStringOrBuffer::Blob(b) if b.needs_to_read_file()) {
            let _ = global.throw(format_args!(
                "File blob not supported yet in this function."
            ));
            return WriteResult::Fail;
        }

        // Rust can't reference an outer `const` generic in a nested `const` item
        // (E0401), so precompute the full label per branch.
        let label: &'static str = if IS_END { "Socket.end" } else { "Socket.write" };

        let byte_offset: usize = 'brk: {
            if offset_value.is_undefined() {
                break 'brk 0;
            }
            if !offset_value.is_any_int() {
                let _ = global.throw_invalid_argument_type(label, "byteOffset", "integer");
                return WriteResult::Fail;
            }
            let i = offset_value.to_int64();
            let Ok(offset) = usize::try_from(i) else {
                let _ = global.throw_range_error(
                    i,
                    jsc::RangeErrorOptions {
                        field_name: b"byteOffset",
                        min: 0,
                        max: jsc::MAX_SAFE_INTEGER,
                        msg: b"",
                    },
                );
                return WriteResult::Fail;
            };
            offset
        };

        let byte_length: usize = 'brk: {
            if length_value.is_undefined() {
                break 'brk buffer.slice().len().saturating_sub(byte_offset);
            }
            if !length_value.is_any_int() {
                let _ = global.throw_invalid_argument_type(label, "byteLength", "integer");
                return WriteResult::Fail;
            }

            let l = length_value.to_int64();

            let Ok(length) = usize::try_from(l) else {
                let _ = global.throw_range_error(
                    l,
                    jsc::RangeErrorOptions {
                        field_name: b"byteLength",
                        min: 0,
                        max: jsc::MAX_SAFE_INTEGER,
                        msg: b"",
                    },
                );
                return WriteResult::Fail;
            };
            length
        };

        let mut bytes = buffer.slice();

        if byte_offset > bytes.len() {
            let _ = global.throw_range_error(
                i64::try_from(byte_offset).expect("int cast"),
                jsc::RangeErrorOptions {
                    field_name: b"byteOffset",
                    min: 0,
                    max: i64::try_from(bytes.len()).expect("int cast"),
                    msg: b"",
                },
            );
            return WriteResult::Fail;
        }

        bytes = &bytes[byte_offset..];

        if byte_length > bytes.len() {
            let _ = global.throw_range_error(
                i64::try_from(byte_length).expect("int cast"),
                jsc::RangeErrorOptions {
                    field_name: b"byteLength",
                    min: 0,
                    max: i64::try_from(bytes.len()).expect("int cast"),
                    msg: b"",
                },
            );
            return WriteResult::Fail;
        }

        bytes = &bytes[..byte_length];

        if global.has_exception() {
            return WriteResult::Fail;
        }
        self.write_bytes::<IS_END>(bytes, buffer_unwritten_data)
    }

    fn write_bytes<const IS_END: bool>(
        &self,
        bytes: &[u8],
        buffer_unwritten_data: bool,
    ) -> WriteResult {
        if !self.takes_writes() {
            return WriteResult::Success {
                wrote: -1,
                total: bytes.len(),
            };
        }
        if IS_END {
            self.update_flags(|f| f.insert(Flags::END_AFTER_FLUSH));
        }

        if bytes.is_empty() {
            if SSL {
                log!("writeOrEnd 0");
                // special condition for SSL_write(0, "", 0)
                // we need to send an empty packet after the buffer is flushed and after the handshake is complete
                // and in this case we need to ignore SSL_write() return value because 0 should not be treated as an error
                self.update_flags(|f| f.insert(Flags::EMPTY_PACKET_PENDING));
                if !self.try_write_empty_packet() {
                    return WriteResult::Success {
                        wrote: -1,
                        total: bytes.len(),
                    };
                }
            }
            return WriteResult::Success { wrote: 0, total: 0 };
        }
        log!("writeOrEnd {}", bytes.len());
        if !buffer_unwritten_data {
            return match self.send_unbuffered(bytes) {
                Ok(sent) => WriteResult::Success {
                    wrote: isize::try_from(sent).expect("int cast"),
                    total: bytes.len(),
                },
                Err(errno) => WriteResult::SendFailed(errno),
            };
        }
        // Ahead of the send: a Duplex transport's `write()` can destroy the socket, and node:net reads the count there.
        self.count_written(bytes.len());
        let (sent, fatal_errno) = self.send(bytes);
        if fatal_errno != 0 {
            return WriteResult::SendFailed(fatal_errno);
        }
        if sent < bytes.len()
            && (self.buffered_data_for_node_net)
                .with_mut(|b| b.append_slice(&bytes[sent..]))
                .is_err()
        {
            self.bytes_written
                .update(|written| written - (bytes.len() - sent) as u64);
            return WriteResult::OutOfMemory;
        }
        WriteResult::Success {
            wrote: isize::try_from(sent).expect("int cast"),
            total: bytes.len(),
        }
    }

    fn try_write_empty_packet(&self) -> bool {
        if SSL {
            // just mimic the side-effect dont actually write empty non-TLS data onto the socket, we just wanna to have same behavior of node.js
            if !self.flags.get().contains(Flags::HANDSHAKE_COMPLETE)
                || self.buffered_data_for_node_net.get().len() > 0
            {
                return false;
            }

            self.update_flags(|f| f.remove(Flags::EMPTY_PACKET_PENDING));
            return true;
        }
        false
    }

    fn can_end_after_flush(&self) -> bool {
        let flags = self.flags.get();
        flags.contains(Flags::IS_ACTIVE)
            && flags.contains(Flags::END_AFTER_FLUSH)
            && !flags.contains(Flags::EMPTY_PACKET_PENDING)
            && !self.has_unsent_bytes()
            && !self.tls_half_waits_to_send_tail()
    }

    /// Sends the queue, then closes a socket that `end()` is waiting to close. Returns false if a send failed for good.
    fn internal_flush(&self) -> bool {
        // A TLS socket whose handshake was rejected has no usable transport:
        // never push the buffered tail at it, and report no error (the
        // rejection is surfaced by the handshake path, not by the flush).
        if SSL && self.flags.get().contains(Flags::REJECTED) {
            return true;
        }
        if self.buffered_data_for_node_net.get().len() > 0
            && self.send_queue(PendingWrites::fail_retry) != 0
        {
            return false;
        }

        let _ = self.try_write_empty_packet();
        self.socket.get().flush();
        self.close_if_flushed();
        true
    }

    pub(crate) fn flush(&self, _: &mut JsScope<'_>) {
        // `end()` → `internal_flush` → `mark_inactive` → `close_and_detach(Normal)`
        // detaches `self.socket` and, for TLS, defers the raw close until the
        // peer's close_notify arrives — leaving `is_active` set so the eventual
        // `on_close` can run `handlers.mark_inactive()`. Without this guard a
        // follow-up `flush()` re-enters `mark_inactive`, sees the detached
        // socket as closed, and decrements `active_connections` a second time;
        // the deferred `on_close` then underflows it. Every other
        // `internal_flush` caller already has this check.
        if self.socket.get().is_detached() {
            return;
        }
        let _ = self.internal_flush();
    }

    /// A forceful close ends the reads of a socket that is already detached, and of the TLS half over it.
    fn drop_reads_if_detached(&self) {
        if SSL && self.socket.get().is_detached() {
            self.update_flags(|f| f.insert(Flags::REJECTED));
            if self.flags.get().contains(Flags::BYPASS_TLS)
                && let Some(tls_half) = self.closing.get().ext::<SocketOwnerRef<Self, SSL>>()
            {
                // SAFETY: as in `tls_half_waits_to_send_tail`.
                unsafe {
                    (*tls_half).with_owner(|tls| tls.update_flags(|f| f.insert(Flags::REJECTED)))
                };
            }
        }
    }

    pub(crate) fn terminate(&self, _: &mut JsScope<'_>) {
        self.drop_reads_if_detached();
        self.close_and_detach(uws::CloseCode::Failure);
        // Over TCP only the wait ends: the kernel has the whole tail and goes on delivering it.
        let code = if SSL {
            uws::CloseCode::Failure
        } else {
            uws::CloseCode::Normal
        };
        let closing = self.closing.get();
        self.closing.detach();
        closing.close(code);
        self.keep_if_still_closing(closing);
    }

    /// `how`: `true` shuts down the read side. An object with `oncomplete` is the `ShutdownWrap` of Node's `handle.shutdown(req)`.
    pub(crate) fn shutdown(&self, cx: &mut JsScope<'_>, how: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        let how = how.to_js();
        let on_complete = match how.is_object() {
            true => how.get(global, "oncomplete")?.filter(|it| it.is_callable()),
            false => None,
        };
        if on_complete.is_none() && how.to_boolean() {
            self.socket.get().shutdown_read();
        } else if !self
            .h2
            .read(|h2| h2.as_ref().is_some_and(|h2| h2.defer_shutdown()))
            && !self.waits_to_send_tail()
            && !self.tls_half_waits_to_send_tail()
        {
            // Otherwise the parser sends the FIN after its output, or `end(data)` does once its tail is sent.
            self.socket.get().shutdown();
        }
        if let Some(on_complete) = on_complete {
            let bound = on_complete.bind(global, how, &bun_core::String::EMPTY, 0.0, &[])?;
            global.queue_microtask(bound, &[JSValue::js_number(0.0)]);
        }
        Ok(())
    }

    pub(crate) fn close(&self, _: &mut JsScope<'_>) {
        // It lingers behind a tail, which closing now could drop.
        if !SSL && !self.closing.get().is_detached() {
            return self.js_unref();
        }
        self.drop_reads_if_detached();
        let socket = self.socket.get();
        // `_handle.close()` is the net.Socket `_destroy()` path. Node closes the fd
        // with no close_notify (crypto_tls.cc sends the alert only from DoShutdown,
        // the end() path), so `.fast_shutdown` raw-closes synchronously: a bare FIN.
        // Not `.normal`: that defers for the peer's reply while we detach + unref
        // below, orphaning the `us_socket_t`. Not `.failure`: that arms
        // SO_LINGER{1,0} → RST and drops data still in the kernel send buffer,
        // which `destroy()` after `write()` must not do. The SSL layer may still
        // defer behind its ciphertext write spill (`ssl_close_after_spill`).
        let code = self.settle_queue_for_close(uws::CloseCode::FastShutdown);
        if self.closes_behind_output(code) {
            return self.close_behind_output();
        }
        socket.close(code);
        self.socket.detach();
        self.keep_if_still_closing(socket);
        self.poll_ref.unref(bun_io::js_vm_ctx());
    }

    pub(crate) fn end(
        &self,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        byte_offset: JsLocal<'_>,
        byte_length: JsLocal<'_>,
        encoding: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        log!("end");
        if self.socket.get().is_detached() {
            return Ok(JSValue::js_number(-1.0));
        }

        // No writable event reaches the raw half of an `upgradeTLS` pair, so nothing would send its tail.
        let queues_tail = !self.flags.get().contains(Flags::BYPASS_TLS);
        let result = self.write_or_end::<true>(
            global,
            data.to_js(),
            byte_offset.to_js(),
            byte_length.to_js(),
            encoding.to_js(),
            queues_tail,
        );
        let result = match result {
            WriteResult::Fail => return Err(jsc::JsError::Thrown),
            WriteResult::SendFailed(send_error) => {
                self.fail_queued_writes(send_error, PendingWrites::fail);
                JSValue::js_number(-1.0)
            }
            WriteResult::OutOfMemory => {
                self.buffered_data_for_node_net
                    .with_mut(|b| b.fail(sys::SystemErrno::ENOMEM));
                self.close_and_detach(uws::CloseCode::Failure);
                JSValue::js_number(-1.0)
            }
            WriteResult::Success { wrote, total } => {
                if usize::try_from(wrote) == Ok(total) {
                    if total > 0 && self.holds_unsent_tls_records() {
                        self.update_flags(|f| f.insert(Flags::QUEUED_TAIL));
                    }
                    let _ = self.internal_flush();
                } else if self.waits_to_send_tail() {
                    self.update_flags(|f| f.insert(Flags::QUEUED_TAIL));
                    self.socket.get().set_owner_holds_tail();
                    self.arm_tail_timeout();
                }
                if queues_tail && wrote >= 0 {
                    JSValue::js_number(total as f64)
                } else {
                    JSValue::js_number(wrote as f64)
                }
            }
        };
        Ok(result)
    }

    /// Returns false for a node:http connection that uWS owns: its server holds the loop for it, and `leave_http` applies the wish.
    fn holds_loop_when_reffed(&self) -> bool {
        let socket = self.socket.get();
        (socket.is_established() && !matches!(socket.socket, uws::InternalSocket::UwsHttp(_)))
            || !self.closing.get().is_detached()
    }

    #[cfg(not(windows))]
    pub(crate) fn is_reffed(&self) -> bool {
        if self.holds_loop_when_reffed() && !self.flags.get().contains(Flags::HELD_BY_SERVER) {
            self.poll_ref.is_active()
        } else {
            self.ref_pollref_on_connect.get()
        }
    }

    pub(crate) fn js_ref(&self) {
        if self.holds_loop_when_reffed() {
            self.poll_ref.ref_(bun_io::js_vm_ctx());
        } else {
            // `connect_finish` holds the loop until then; `on_open` applies this.
            self.ref_pollref_on_connect.set(true);
        }
    }

    pub(crate) fn js_unref(&self) {
        if self.holds_loop_when_reffed() {
            self.poll_ref.unref(bun_io::js_vm_ctx());
        } else {
            self.ref_pollref_on_connect.set(false);
        }
    }

    pub(crate) fn finalize(&self) {
        log!("finalize() {}", core::ptr::from_ref(self) as usize);
        // Its handle is in the JS heap, which `self` can outlive.
        self.spare_read_buffer.take();
        if !self.socket.get().is_closed() {
            self.socket.get().prepare_for_finalize();
            self.close_and_detach(uws::CloseCode::Failure);
        } else {
            self.detach_h2();
        }
    }

    pub(crate) fn reload(&self, cx: &mut JsScope<'_>, options: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        let opts = options.to_js();

        if self.socket.get().is_detached() {
            return Ok(());
        }

        if !opts.is_object() {
            return Err(global.throw(format_args!("Expected options object")));
        }

        let socket_obj = opts
            .get(global, "socket")?
            .ok_or_else(|| global.throw(format_args!("Expected \"socket\" option")))?;

        // The "socket" getter can close this socket, which drops its handlers.
        let Some(handlers) = self.handlers_opt() else {
            return Ok(());
        };
        // Parse and validate first: the option getters run user JS that can
        // close this socket and repoint its `Handlers`.
        let reloaded = Handlers::prepare_reload(global, socket_obj)?;
        if !self.handlers_are(&handlers) {
            return Ok(());
        }
        // Update the callbacks of the existing cell in place, so the listener
        // and every socket sharing it observe them; nothing else about the
        // shared `Handlers` (mode, active_connections) is touched.
        handlers.apply_reload(global, &reloaded);

        Ok(())
    }

    pub(crate) fn get_fd<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        // On Windows the fd is a SOCKET handle, for which `.crt()` panics.
        use bun_sys_jsc::FdJsc as _;
        JsLocal::new(
            heap,
            self.socket.get().fd().to_js_without_making_crt_owned(),
        )
    }

    pub(crate) fn get_bytes_written(&self) -> f64 {
        self.total_bytes_written() as f64
    }

    pub(crate) fn get_write_queue_size(&self, cx: &mut JsScope<'_>) -> JsResult<f64> {
        let size = self.write_queue_size() as f64;
        let wrapper = self.this_value.try_get().filter(|_| SSL);
        add_duplex_queue_size(cx, wrapper, size)
    }
}

/// `size` and what the stream under `tls_socket` holds, if it was made over one.
fn add_duplex_queue_size(
    cx: &mut JsScope<'_>,
    tls_socket: Option<JSValue>,
    size: f64,
) -> JsResult<f64> {
    let Some(stream) = tls_socket.and_then(js_TLSSocket::duplex_origin_get_cached) else {
        return Ok(size);
    };
    let held = (stream.get(cx.global(), "writableLength")?).filter(|it| it.is_number());
    Ok(size + held.map_or(0.0, |it| it.as_number()))
}

impl TLSSocket {
    pub(crate) fn upgrade_tls(&self, _: &mut JsScope<'_>, _: JsLocal<'_>) -> JsResult<JSValue> {
        Ok(JSValue::UNDEFINED)
    }
}

impl TCPSocket {
    /// In-place TCP→TLS upgrade. The underlying `us_socket_t` is
    /// `adoptTLS`'d into the per-VM TLS group with a fresh (or
    /// SecureContext-shared) `SSL_CTX*`. Returns `[raw, tls]` — two
    /// `TLSSocket` wrappers over one fd: `tls` is the encrypted view that
    /// owns dispatch; `raw` has `bypass_tls` set so node:net's
    /// `socket._handle` can pipe pre-handshake/tunnelled bytes via
    /// `us_socket_raw_write`. No second context, no `Handlers.clone()`.
    pub(crate) fn upgrade_tls(
        self: &RefPtr<Self>,
        cx: &mut JsScope<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        self.upgrade_tls_impl(global, options.to_js(), false)
    }

    /// `defers_server_identity`: node:tls owns hostname policy in its JS layer
    /// (`checkServerIdentity`), so its internal entry point sets it; the public
    /// `upgradeTLS` never does.
    fn upgrade_tls_impl(
        self: &RefPtr<Self>,
        global: &JSGlobalObject,
        opts: JSValue,
        defers_server_identity: bool,
    ) -> JsResult<JSValue> {
        // adoptTLS needs a real `*us_socket_t`. `.connecting` (DNS /
        // happy-eyeballs in flight) and `.upgradedDuplex` have no fd to
        // adopt; the old `isDetached()/isNamedPipe()` guard let those
        // through and the `.connected` payload read below would then be
        // illegal-union-access on a `.connecting` socket.
        if self.own_connected_socket().is_none() {
            return Err(global.throw_invalid_arguments(format_args!(
                "upgradeTLS requires an established socket"
            )));
        }
        let owner = self.get_handlers().owner.get();
        let options = UpgradeOptions::from_js(
            global,
            opts,
            if self.is_server() {
                TlsRole::Server
            } else {
                TlsRole::Client
            },
        )?;
        options.handlers.owner.set(owner);
        let role = options.role;

        // An option getter can close this socket, or re-enter upgradeTLS and adopt its fd.
        let Some(raw_socket) = self.own_connected_socket() else {
            return Err(global.throw_invalid_arguments(format_args!(
                "upgradeTLS requires an established socket"
            )));
        };
        // The TLS socket would start in the middle of the data that `end(data)` took.
        if self.waits_to_send_tail() {
            return Err(global.throw_invalid_arguments(format_args!(
                "upgradeTLS requires a socket that has not ended"
            )));
        }

        let vm = options.handlers.vm;
        let verify = options.server_verify();
        let tls = options.new_socket(defers_server_identity);
        tls.update_flags(|f| f.insert(self.flags.get() & Flags::ENDS_ON_PEER_FIN));
        tls.connection.set(self.connection.get().clone());
        let sni: Option<&core::ffi::CStr> =
            options.config.as_ref().and_then(|c| c.server_name_cstr());
        let loop_ = vm.uws_loop();
        // The TLS socket stays with the context the TCP socket belongs to, whoever upgrades it.
        let accepted = self
            .handlers
            .get()
            .as_ref()
            .is_some_and(|handlers| handlers.mode == SocketMode::Server);
        let groups = if accepted {
            // In its listener's own group: the listener's context.
            let listener_context = self
                .handlers
                .get()
                .as_ref()
                .and_then(|handlers| handlers.listener().map(|listener| listener.context));
            let context =
                listener_context.map_or_else(|| vm.root_context(), |id| vm.context_of(id));
            vm.client_socket_groups_in(context)
        } else {
            // SAFETY: client sockets only join a `SocketGroups` group.
            unsafe { bun_jsc::rare_data::SocketGroups::of(raw_socket) }
        };
        let group = groups.bun_connect_group::<true>(loop_);
        let Some(_retired) = group.adopt_tls_for(
            &**self,
            tls.clone(),
            &options.ctx,
            sni,
            role,
            verify.request_cert,
            verify.reject_unauthorized,
        ) else {
            let err = boringssl_sys::ERR_get_error();
            if err != 0 {
                return Err(global.throw_value(boringssl_err_to_js(global, err)));
            }
            return Err(global.throw(format_args!(
                "Failed to upgrade socket from TCP -> TLS. Is the TLS config correct?",
            )));
        };

        // Retire the original TCP wrapper before any TLS dispatch can run
        // back into JS — it must not see two live owners on one fd. Its
        // *Handlers are TRANSFERRED to the raw twin (the `[raw, tls]`
        // contract is: index 0 keeps the pre-upgrade callbacks and sees
        // ciphertext, index 1 gets the new ones and sees plaintext).
        let raw_handlers = self.take_handlers();
        // Preserve `socket.unref()` across the upgrade — node:tls callers
        // that unref the underlying TCP socket before upgrading must not
        // suddenly hold the loop open via the TLS wrapper.
        let was_reffed = self.poll_ref.is_active();
        // Capture before downgrade so the cached `data` (net.ts stores
        // `{self: net.Socket}` there) survives onto the raw twin.
        let original_data: JSValue =
            Self::data_get_cached(self.get_this_value(global)).unwrap_or(JSValue::UNDEFINED);
        original_data.ensure_still_alive();
        if self.flags.get().contains(Flags::IS_ACTIVE) {
            self.poll_ref.disable();
            self.update_flags(|f| f.remove(Flags::IS_ACTIVE));
            // Do NOT mark_inactive raw_handlers — ownership of the
            // active_connections=1 it holds is transferring to `raw`.
            self.this_value.downgrade();
        }
        self.detach_h2();

        // The `raw` half — same `us_socket_t*`, ORIGINAL pre-upgrade
        // *Handlers, writes bypass SSL. Dispatch reaches it via the
        // `ssl_raw_tap` ciphertext hook, never via the ext slot.
        let raw = TLSSocket::new(raw_handlers);
        // IS_ACTIVE so `raw.on_close` releases `raw_handlers`, which already count this connection from `self`.
        raw.flags.set(Flags::BYPASS_TLS | Flags::IS_ACTIVE);
        // Same fd as the TCP wrapper it replaces, so the count carries over.
        raw.bytes_written.set(self.bytes_written.get());
        raw.bytes_read.set(self.bytes_read.get());
        tls.timeout_seconds.set(self.timeout_seconds.get());
        let tls_js_value = tls.get_this_value(global);
        let raw_js_value = raw.get_this_value(global);
        tls.twin.set(Some(raw));
        // SAFETY: the socket of `tls` is not closed. `on_close` takes the twin; else `forget_socket_without_close_event`
        // detaches it. node:net does not dial a raw half.
        unsafe { SocketWithOwner::new(&tls.twin, tls.socket.get()) }.attach();
        TLSSocket::data_set_cached(tls_js_value, global, options.data);
        // `raw` keeps the pre-upgrade `data` so its callbacks emit on the
        // original net.Socket, not the TLS one.
        TLSSocket::data_set_cached(raw_js_value, global, original_data);

        tls.mark_active();
        if was_reffed {
            tls.poll_ref.ref_(bun_io::js_vm_ctx());
        }

        // Fire onOpen with the right `this`, then send ClientHello. Doing
        // it before ext was repointed would have ALPN/onOpen land in the
        // dead TCPSocket.
        // What settling in the new socket's `on_open` left pending (a
        // terminating VM) is not run over: the handshake re-enters JS.
        tls.on_open()?;
        raw_socket.start_tls_handshake();
        // The socket being wrapped may have had its readable interest off (an
        // accepted socket nobody was reading yet — its ClientHello is still in
        // the kernel buffer); make sure the adopted TLS socket is reading so
        // the handshake can be driven. A no-op when it was already reading.
        raw_socket.resume();
        // Feed bytes that arrived before the upgrade (already pulled off the fd
        // by the plain-TCP layer) into the TLS engine exactly as if they had
        // just been received — for a server-side wrap this is the ClientHello.
        if !options.initial_data.is_empty() {
            raw_socket.tls_feed(options.initial_data.as_slice());
        }
        // After the feed: `raw` handed those bytes over, it is not shown them again.
        // SAFETY: `adopt_tls_for` gave it the kind of `tls`, which it keeps.
        unsafe { bun_uws_sys::us_socket::us_socket_set_ssl_raw_tap(raw_socket, 1) };

        let array = JSValue::create_empty_array(global, 2)?;
        array.put_index(global, 0, raw_js_value)?;
        array.put_index(global, 1, tls_js_value)?;
        Ok(array)
    }
}

pub(crate) type TCPSocket = NewSocket<false>;
pub(crate) type TLSSocket = NewSocket<true>;

// ──────────────────────────────────────────────────────────────────────────
// WriteResult
// ──────────────────────────────────────────────────────────────────────────

enum WriteResult {
    Fail,
    /// The send failed for good, with this errno in uSockets' numbering.
    SendFailed(c_int),
    /// What the socket didn't take can't be queued.
    OutOfMemory,
    /// `wrote` is -1 if the socket takes no writes.
    Success {
        wrote: isize,
        total: usize,
    },
}

pub(crate) struct DeferredWriteCompletion<const SSL: bool> {
    socket: RefPtr<NewSocket<SSL>>,
    /// A closed socket holds its wrapper weakly.
    this_value: jsc::Strong,
    handlers: Rc<Handlers>,
    /// A `connect()` made before the task runs puts another cell in the wrapper's slot.
    _cell_root: jsc::Strong,
    /// `None`: close the socket if its reads are still stopped. `on_close` reports the failed write.
    status: Option<c_int>,
}

impl<const SSL: bool> DeferredWriteCompletion<SSL> {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub(crate) fn run(self: Box<Self>) {
        if let Some(status) = self.status {
            self.handlers
                .call_write_complete(self.this_value.get(), status);
        } else if self.socket.lost_write_of_stopped_reader() {
            self.socket.socket.get().close(uws::CloseCode::Failure);
        }
    }
}

impl<const SSL: bool> bun_event_loop::BoxedTask for DeferredWriteCompletion<SSL> {
    const TAG: bun_event_loop::TaskTag = if SSL {
        bun_event_loop::task_tag::TLSSocketWriteCompletion
    } else {
        bun_event_loop::task_tag::TCPSocketWriteCompletion
    };
    fn release_unrun(self: Box<Self>) {}
    fn context(&self) -> bun_event_loop::ContextId {
        self.handlers.context()
    }
}

pub(crate) struct StoredVerifyError {
    pub code: Box<[u8]>,
    pub reason: Box<[u8]>,
}

// ──────────────────────────────────────────────────────────────────────────
// Flags
// ──────────────────────────────────────────────────────────────────────────

bitflags::bitflags! {
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct Flags: u32 {
        const IS_ACTIVE            = 1 << 0;
        /// node:http let go of the connection in a finalizer, or after script ended.
        const CLOSED_SILENTLY      = 1 << 1;
        const AUTHORIZED           = 1 << 2;
        const HANDSHAKE_COMPLETE   = 1 << 3;
        const EMPTY_PACKET_PENDING = 1 << 4;
        const END_AFTER_FLUSH      = 1 << 5;
        /// The kernel didn't take `end(data)` at once. Over TLS this is cleared when it has the last record.
        const QUEUED_TAIL          = 1 << 6;
        const IS_PAUSED            = 1 << 7;
        /// Set for `allowHalfOpen: false` on `Bun.listen` / `Bun.connect`. `on_end` closes the socket.
        const ENDS_ON_PEER_FIN     = 1 << 8;
        /// Set on the `raw` half of an `upgradeTLS` pair. Writes route through
        /// `us_socket_raw_write` (bypassing the SSL layer) so node:net can pipe
        /// pre-handshake bytes / read the underlying TCP stream.
        const BYPASS_TLS           = 1 << 9;
        /// The socket refuses writes and delivers no data until it connects again. Set by a
        /// handshake that failed or that the policy refused, and by a forceful close of a
        /// detached socket.
        const REJECTED             = 1 << 10;
        /// The `close` handler has run, and the connection still waits for its peer.
        const CLOSE_REPORTED       = 1 << 20;
        /// The handle of a `net.Socket`, dialed or accepted.
        const BELONGS_TO_NODE_NET  = 1 << 11;
        const REJECT_UNAUTHORIZED  = 1 << 12;
        /// Set only by the node:net / node:tls socket constructors: their JS
        /// layer owns server-identity policy (`checkServerIdentity`), so the
        /// native name check does not run for them.
        const DEFERS_SERVER_IDENTITY = 1 << 13;
        /// `upgradeTLS({ isServer: true })`: the socket acts as the TLS server
        /// even though its `Handlers` mode is `Client` (no listener), so the
        /// client-only server-identity check must not run against its peer.
        const TLS_SERVER_ROLE      = 1 << 14;
        /// node:net's `pauseOnConnect`: paused in `on_open` (plain; free for a socket that was registered with `LIBUS_SOCKET_OPEN_PAUSED`) or after the handshake (TLS).
        const PAUSE_ON_CONNECT     = 1 << 15;
        /// `ALPNCallback` refused the client's protocols, so `us_dispatch_alpn_select` sends the fatal alert.
        const ALPN_REFUSED         = 1 << 16;
        /// A send is reading `buffered_data_for_node_net`, so its caller frees the queue if the socket closes.
        const SENDING_QUEUE        = 1 << 17;
        /// node:net's `fdIsWriteOnly`: `do_connect` gives the descriptor to an `FdPipe`, not to uSockets.
        const WRITE_ONLY_FD        = 1 << 18;
        /// C++ points at this socket for a node:http connection, or for the `ws` WebSocket made of it, until `Bun__NodeHTTPSocket__onClose`. The ext of the `us_socket_t` is uWS's.
        const HELD_BY_SERVER       = 1 << 19;
        /// `on_handshake` is calling node:net.
        const IN_ON_HANDSHAKE      = 1 << 22;
        /// `on_handshake` calls `writeComplete` before it returns.
        const WRITE_COMPLETE_PENDING  = 1 << 21;
        /// TCP_NODELAY is known to be on, so asking for it again costs no syscall. node:net asks for each connection of an http.Server, and the accept has set it.
        const NO_DELAY = 1 << 30;
        /// The `ws` package's WebSocket on this connection has closed, and the kernel had taken everything it queued.
        const CLOSED_WITH_ALL_DATA_SENT = 1 << 31;
    }
}

impl Flags {
    fn initial(reject_unauthorized: bool) -> Flags {
        let mut flags = Flags::empty();
        flags.set(Flags::REJECT_UNAUTHORIZED, reject_unauthorized);
        flags
    }
}

/// What `upgradeTLS()` and node:tls's two forms of it, over a descriptor and over a stream, read from their options.
struct UpgradeOptions {
    role: TlsRole,
    handlers: Rc<Handlers>,
    /// Nothing else holds the handlers' callback cell until the TLS socket's wrapper does.
    _cell_root: jsc::Strong,
    /// Bytes read off the wire before the upgrade, such as a ClientHello in the readable buffer of the wrapped socket.
    initial_data: Vec<u8>,
    ctx: boringssl_sys::OwnedSslCtx,
    /// The server name, the ALPN protocols and the peer-certificate policy. `None` for a bare `secureContext`.
    config: Option<SSLConfig>,
    data: JSValue,
}

impl UpgradeOptions {
    /// An explicit `isServer` wins over how the wrapped socket was created, as in Node.
    fn from_js(global: &JSGlobalObject, opts: JSValue, default_role: TlsRole) -> JsResult<Self> {
        let Some(object) = opts.get_object() else {
            return Err(global.throw(format_args!("Expected options object")));
        };
        let role = match opts.get_truthy(global, "isServer")? {
            Some(value) if value.to_boolean() => TlsRole::Server,
            Some(_) => TlsRole::Client,
            None => default_role,
        };
        let socket_obj = opts
            .get(global, "socket")?
            .ok_or_else(|| global.throw(format_args!("Expected \"socket\" option")))?;
        let initial_data: Vec<u8> = match opts.get_truthy(global, "initialData")? {
            Some(v) => StringOrBuffer::from_js(global, v)?
                .map(|data| data.slice().to_vec())
                .unwrap_or_default(),
            None => Vec::new(),
        };
        // Client mode: no listener owns these handlers. `Flags::TLS_SERVER_ROLE` carries the server role.
        let handlers = Handlers::from_js(global, socket_obj, SocketMode::Client)?;
        let cell_root = handlers.root_cell(global);
        let vm = handlers.vm;

        // node:net passes what `[buntls]` returns as `tls`, so its SecureContext is `tls.secureContext`. Userland may pass it top-level.
        let mut given_ctx = SecureContext::ctx_from_options(global, opts)?;
        let tls_js = opts.get_truthy(global, "tls")?;
        if given_ctx.is_none()
            && let Some(tls_js) = tls_js
        {
            given_ctx = SecureContext::ctx_from_options(global, tls_js)?;
        }
        let (ctx, config) = if let Some(ctx) = given_ctx {
            let config = match tls_js {
                Some(t) if !t.is_boolean() => ParsedTls::from_js(vm, global, t, role)?.or_none(),
                _ => None,
            };
            (ctx, config)
        } else if let Some(tls_js) = tls_js {
            let config = if tls_js.is_boolean() {
                vm.tls_config(Default::default(), role)
            } else {
                let parsed = ParsedTls::from_js(vm, global, tls_js, role)?;
                match role {
                    TlsRole::Server => parsed
                        .or_none()
                        .ok_or_else(|| global.throw(format_args!("Expected \"tls\" option")))?,
                    TlsRole::Client => {
                        // A client's object that sets no option is `true`, as in `Bun.connect`.
                        parsed.or_defaults(vm)
                    }
                }
            };
            (Self::cached_ctx(global, &config, role)?, Some(config))
        } else {
            return Err(global.throw(format_args!("Expected \"tls\" option")));
        };

        let data = object
            .fast_get(global, jsc::BuiltinName::Data)?
            .unwrap_or_default();
        Ok(Self {
            role,
            handlers,
            _cell_root: cell_root,
            initial_data,
            ctx,
            config,
            data,
        })
    }

    /// The per-VM cache: `tls: true` and `{ servername }` share the context of `Bun.connect`, and upgrades that name one CA share theirs.
    fn cached_ctx(
        global: &JSGlobalObject,
        config: &SSLConfig,
        role: TlsRole,
    ) -> JsResult<boringssl_sys::OwnedSslCtx> {
        let mut create_err = uws::create_bun_socket_error_t::none;
        let get_or_create = match role {
            TlsRole::Server => SSLContextCache::get_or_create_for_server,
            TlsRole::Client => SSLContextCache::get_or_create_for_client,
        };
        if let Some(ctx) = get_or_create(&config.as_usockets(), &mut create_err) {
            return Ok(ctx);
        }
        // Only the CA and cipher cases set the error. A bad cert, key or DH leaves the detail on BoringSSL's error queue.
        Err(
            global.throw_value(if create_err != uws::create_bun_socket_error_t::none {
                crate::socket::uws_jsc::create_bun_socket_error_to_js(create_err, global)
            } else {
                boringssl_err_to_js(global, boringssl_sys::ERR_get_error())
            }),
        )
    }

    /// A server's `requestCert` and `rejectUnauthorized`. A bare `secureContext` has them in its verify mode.
    fn server_verify(&self) -> ServerVerify {
        let ctx = Some(&*self.ctx);
        match &self.config {
            Some(c) => ServerVerify {
                request_cert: c.request_cert != 0,
                reject_unauthorized: c.reject_unauthorized != 0,
            },
            None => ServerVerify {
                request_cert: server_ctx_requests_cert(ctx),
                reject_unauthorized: server_ctx_rejects_unauthorized(ctx),
            },
        }
    }

    /// The TLS socket of the upgrade. It has no transport yet.
    fn new_socket(&self, defers_server_identity: bool) -> RefPtr<TLSSocket> {
        let config = self.config.as_ref();
        let mut flags = Flags::initial(upgrade_reject_policy(
            self.handlers.vm,
            config,
            self.role,
            Some(&self.ctx),
        ));
        flags.set(Flags::DEFERS_SERVER_IDENTITY, defers_server_identity);
        flags.set(Flags::TLS_SERVER_ROLE, self.role == TlsRole::Server);
        let tls = TLSSocket::new(Some(Rc::clone(&self.handlers)));
        tls.protos
            .set(config.and_then(|c| c.protos_bytes().map(Box::<[u8]>::from)));
        tls.server_name
            .set(config.and_then(|c| c.server_name_bytes().map(Box::<[u8]>::from)));
        tls.flags.set(flags);
        tls
    }
}

/// Reject policy for an `upgradeTLS`/duplex socket: a parsed config wins.
fn upgrade_reject_policy(
    vm: &VirtualMachine,
    cfg: Option<&SSLConfig>,
    role: TlsRole,
    ctx: Option<&SSL_CTX>,
) -> bool {
    if cfg.is_none() && role == TlsRole::Server {
        server_ctx_rejects_unauthorized(ctx)
    } else {
        crate::socket::resolve_reject_unauthorized(vm, cfg, role)
    }
}

/// The policy a server-side `SSL_CTX` was built with: `us_ssl_ctx_from_options` sets
/// `FAIL_IF_NO_PEER_CERT` iff the context was created with `requestCert` and `rejectUnauthorized`.
pub(crate) fn server_ctx_rejects_unauthorized(ctx: Option<&SSL_CTX>) -> bool {
    let Some(ctx) = ctx else { return false };
    const MODE: c_int =
        boringssl_sys::SSL_VERIFY_PEER | boringssl_sys::SSL_VERIFY_FAIL_IF_NO_PEER_CERT;
    boringssl_sys::SSL_CTX_get_verify_mode(ctx) & MODE == MODE
}

pub(crate) fn server_ctx_requests_cert(ctx: Option<&SSL_CTX>) -> bool {
    let Some(ctx) = ctx else { return false };
    boringssl_sys::SSL_CTX_get_verify_mode(ctx) & boringssl_sys::SSL_VERIFY_PEER != 0
}

// ──────────────────────────────────────────────────────────────────────────
// SocketMode
// ──────────────────────────────────────────────────────────────────────────

/// Unified socket mode replacing the old is_server bool + TLSMode pair.
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum SocketMode {
    /// Default — TLS client or non-TLS socket
    Client,
    /// Listener-owned server. TLS (if any) configured at the listener level.
    Server,
}

impl SocketMode {
    /// Returns true for any mode that acts as a TLS server (ALPN, handshake direction).
    pub(crate) fn is_server(self) -> bool {
        self == SocketMode::Server
    }

    pub(crate) fn tls_role(self) -> TlsRole {
        match self {
            SocketMode::Client => TlsRole::Client,
            SocketMode::Server => TlsRole::Server,
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Free-standing host functions
// ──────────────────────────────────────────────────────────────────────────

/// node:tls's `tls.connect({ socket })` entry point: same upgrade as the
/// public `upgradeTLS`, but hostname policy stays with node's JS layer.
pub(crate) fn upgrade_tls_deferred<'a>(
    cx: &mut JsScope<'a>,
    socket: BunSocket<'a>,
    options: JsLocal<'a>,
) -> JsResult<JSValue> {
    match socket {
        BunSocket::Tcp(this) => this.upgrade_tls_impl(cx.global(), options.to_js(), true),
        BunSocket::Tls(this) => this.upgrade_tls(cx, options),
    }
}

pub(crate) fn remove_tls<'a>(cx: &mut JsScope<'a>, socket: BunSocket<'a>) -> JSValue {
    let BunSocket::Tls(tls) = socket else {
        return JSValue::UNDEFINED;
    };
    if tls.own_connected_socket().is_none() {
        return JSValue::UNDEFINED;
    }
    let tcp = TCPSocket::new(tls.handlers_opt());
    tcp.update_flags(|flags| flags.insert(Flags::BELONGS_TO_NODE_NET));
    let Some(_retired) = uws::UnownedSocket::remove_tls_for::<TLSSocket, _>(tls, tcp.clone())
    else {
        return JSValue::UNDEFINED;
    };
    let tcp_js_value = tcp.get_this_value(cx.global());
    // In this order, or a listener that has stopped would see its last connection go.
    tcp.mark_active();
    tcp.poll_ref.ref_(bun_io::js_vm_ctx());
    tls.mark_inactive();
    tcp_js_value
}

/// node:net, right before it closes the raw half of an `upgradeTLS` pair.
pub(crate) fn discard_input(socket: SocketHandle<'_>) {
    match socket {
        SocketHandle::Tcp(this) => this.socket.get().discard_input(),
        SocketHandle::Tls(this) => this.socket.get().discard_input(),
        SocketHandle::Ignored(_) => {}
    }
}

/// node:net's `destroy()`: drops the handshake flight held for the handshake callback.
pub(crate) fn release_held_flight(socket: SocketHandle<'_>) {
    match socket {
        // The raw half of an `upgradeTLS` pair shares the socket of its TLS half.
        SocketHandle::Tcp(this) => this.socket.get().release_held_flight(),
        SocketHandle::Tls(this) => this.socket.get().release_held_flight(),
        SocketHandle::Ignored(_) => {}
    }
}

/// node:tls with the built-in `checkServerIdentity`: `server_identity` refuses a wrong name like Bun.connect's.
pub(crate) fn check_server_identity_in_handshake(socket: SocketHandle<'_>, in_handshake: bool) {
    if let SocketHandle::Tls(this) = socket {
        this.update_flags(|f| f.set(Flags::DEFERS_SERVER_IDENTITY, !in_handshake));
    }
}

/// For node:tls, from the `open` handler: the handshake has not started.
pub(crate) fn enable_tls_callbacks(socket: SocketHandle<'_>, sessions: bool, ocsp: bool) {
    if let SocketHandle::Tls(this) = socket
        && let Some(ssl) = this.socket.get().ssl()
    {
        tls_socket_functions::ffi::us_ssl_enable_tls_callbacks(
            // SAFETY: an attached socket is open, and the call runs no JS.
            unsafe { &*ssl },
            sessions.into(),
            ocsp.into(),
        );
    }
}

pub(crate) fn enable_tls_trace(socket: SocketHandle<'_>) {
    if let SocketHandle::Tls(this) = socket
        && let Some(ssl) = this.socket.get().ssl()
    {
        // SAFETY: an attached socket is open, and the call runs no JS.
        tls_socket_functions::ffi::us_ssl_enable_trace(unsafe { &*ssl });
    }
}

pub(crate) fn answer_tls_callback(socket: SocketHandle<'_>, kind: i32, data: &[u8]) -> bool {
    let SocketHandle::Tls(this) = socket else {
        return false;
    };
    this.socket.get().ssl().is_some_and(|ssl| {
        // SAFETY: an attached socket is open, the call runs no JS, and it copies `data`.
        unsafe {
            tls_socket_functions::ffi::us_ssl_answer_tls_callback(
                &*ssl,
                kind,
                data.as_ptr(),
                data.len(),
            ) != 0
        }
    })
}

pub(crate) fn write_bypassing_tls(socket: SocketHandle<'_>, data: &[u8]) -> i32 {
    match socket {
        SocketHandle::Tls(this) if this.takes_writes() => this.socket.get().write_plaintext(data),
        _ => -1,
    }
}

/// `tls.connect()`'s first 'connect' listener, where node sends the ClientHello.
pub(crate) fn first_flight_before_fin(socket: SocketHandle<'_>) {
    if let SocketHandle::Tls(this) = socket {
        this.socket.get().set_first_flight_before_fin();
    }
}

/// node:tls with a `pskCallback`, from the `open` handler. False if the hint is refused.
pub(crate) fn use_psk(socket: SocketHandle<'_>, identity_hint: &[u8]) -> bool {
    let SocketHandle::Tls(this) = socket else {
        return true;
    };
    // SAFETY: an attached socket is open, and nothing here runs JS.
    let Some(ssl) = (unsafe { this.socket.get().ssl_mut() }) else {
        return true;
    };
    let hint = bun_core::ZBox::from_bytes(identity_hint);
    !bun_core::strings::contains_char(identity_hint, 0)
        && tls_socket_functions::ffi::us_ssl_on_psk(ssl, hint.as_zstr().into()) != 0
}

/// node:tls over a stream that has no descriptor to adopt. Returns the TLS socket and the listeners for the stream's 'data', 'end' and 'close'.
pub(crate) fn upgrade_duplex_to_tls<'a>(
    cx: &mut JsScope<'a>,
    duplex: JsLocal<'a>,
    options: JsLocal<'a>,
    half_open: bool,
) -> JsResult<JSValue> {
    let global = cx.global();
    // The upgraded socket is the calling script's.
    let context = global.bun_vm().context_of_caller();
    let options = UpgradeOptions::from_js(global, options.to_js(), TlsRole::Client)?;
    options.handlers.owner.set(super::HandlersOwner::NodeNet);
    // node:tls owns server-identity policy in its JS layer.
    let tls = options.new_socket(true);
    let tls_js_value = tls.get_this_value(global);
    TLSSocket::data_set_cached(tls_js_value, global, options.data);
    let server_verify = options.server_verify();
    let engine = UpgradedDuplex::upgrade(
        global,
        context,
        duplex.to_js(),
        tls,
        tls_js_value,
        options.ctx,
        options.role,
        server_verify,
        half_open,
    );

    let array = JSValue::create_empty_array(global, 2)?;
    array.put_index(global, 0, tls_js_value)?;
    array.put_index(global, 1, engine.get_js_handlers(global)?)?;
    Ok(array)
}

pub(crate) fn rejects_unauthorized(socket: SocketHandle<'_>) -> bool {
    matches!(socket, SocketHandle::Tls(this) if this.flags.get().contains(Flags::REJECT_UNAUTHORIZED))
}

pub(crate) fn uses_secure_context(socket: SocketHandle<'_>, context: &SecureContext) -> bool {
    let SocketHandle::Tls(this) = socket else {
        return false;
    };
    this.socket.get().ssl().is_some_and(|ssl| {
        // SAFETY: an attached socket is open.
        let current = unsafe { boringssl_sys::SSL_get_SSL_CTX(ssl) };
        core::ptr::addr_eq(current, context.ctx.as_ptr())
    })
}

pub(crate) fn is_named_pipe_socket(socket: SocketHandle<'_>) -> bool {
    match socket {
        SocketHandle::Tcp(this) => this.socket.get().is_transport(),
        SocketHandle::Tls(this) => this.socket.get().is_transport(),
        SocketHandle::Ignored(_) => false,
    }
}

pub(crate) fn is_owned_by_http(socket: SocketHandle<'_>) -> bool {
    let transport = match socket {
        SocketHandle::Tcp(this) => this.socket.get().socket,
        SocketHandle::Tls(this) => this.socket.get().socket,
        SocketHandle::Ignored(_) => return false,
    };
    matches!(transport, uws::InternalSocket::UwsHttp(_))
}

pub(crate) fn get_bytes_read(socket: SocketHandle<'_>) -> f64 {
    match socket {
        SocketHandle::Tcp(this) => this.total_bytes_read() as f64,
        SocketHandle::Tls(this) => this.total_bytes_read() as f64,
        SocketHandle::Ignored(_) => 0.0,
    }
}

pub(crate) fn recycle_read_buffer(
    cx: &mut JsScope<'_>,
    socket: SocketHandle<'_>,
    buffer: JsLocal<'_>,
) {
    if !buffer.to_js().is_object() {
        return;
    }
    let spare = jsc::Weak::create_passive(buffer.to_js(), cx.global());
    match socket {
        SocketHandle::Tcp(this) => this.spare_read_buffer.set(spare),
        SocketHandle::Tls(this) => this.spare_read_buffer.set(spare),
        SocketHandle::Ignored(_) => {}
    }
}

pub(crate) fn has_pending_read(socket: SocketHandle<'_>) -> bool {
    match socket {
        SocketHandle::Tcp(this) => this.has_pending_read(),
        SocketHandle::Tls(this) => this.has_pending_read(),
        SocketHandle::Ignored(_) => false,
    }
}

pub(crate) fn create_socket_pair(cx: &mut JsScope<'_>) -> JsResult<[c_int; 2]> {
    jsc::mark_binding!();
    let global = cx.global();

    #[cfg(windows)]
    {
        return Err(global.throw(format_args!("Not implemented on Windows")));
    }

    #[cfg(not(windows))]
    {
        match sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, true) {
            Ok(pair) => Ok(pair.map(sys::Fd::native)),
            Err(err) => Err(global.throw_value(err.to_js(global))),
        }
    }
}

unsafe extern "C" {
    /// The socket of a `WebSocket` or of a node:http server socket's native handle. Null for
    /// anything else, and for one that isn't connected.
    safe fn Bun__usSocketForTesting(value: JSValue) -> *mut uws::us_socket_t;
}

/// `setSocketOptions(socket, 1 | 2, size)` of `bun:internal-for-testing`: SO_SNDBUF (1) or
/// SO_RCVBUF (2).
pub(crate) fn set_socket_options(
    cx: &mut JsScope<'_>,
    socket: AnySocket<'_>,
    option: i32,
    size: i32,
) -> JsResult<()> {
    let global = cx.global();
    let as_ptr = uws::us_socket_t::as_mut_ptr;
    let socket = match socket {
        AnySocket::Tcp(socket) => socket.socket.get().socket.get().map(as_ptr),
        AnySocket::Tls(socket) => socket.socket.get().socket.get().map(as_ptr),
        AnySocket::ServerWebSocket(websocket) => websocket.us_socket(),
        AnySocket::WebSocket(websocket) => websocket.us_socket(),
        AnySocket::Other(other) => {
            NonNull::new(Bun__usSocketForTesting(other.to_js())).map(NonNull::as_ptr)
        }
    };
    let Some(socket) = socket else {
        return Err(global.throw(format_args!("Expected a connected socket")));
    };

    let buffer = match option {
        1 => SocketBuffer::Send,
        2 => SocketBuffer::Receive,
        _ => {
            return Err(global.throw(format_args!(
                "Expected 1 (send buffer) or 2 (receive buffer)"
            )));
        }
    };

    let mut value: c_int = 0;
    // SAFETY: each arm gave a connected socket, and no script has run since.
    let res = unsafe { &*socket }.buffer_size(buffer, size, &mut value);
    if let Some(err) = get_us_error::<true>(res, sys::Tag::setsockopt) {
        return Err(global.throw_value(err.to_js(global)));
    }

    Ok(())
}

pub(crate) mod testing_apis {
    use super::*;
    #[cfg(socket_fault_injection)]
    use crate::generated_bindgen::socket_body::SocketFaultErrnoName;
    use crate::generated_bindgen::socket_body::SocketFaultRule;

    pub(crate) fn socket_fault_injection_available() -> bool {
        cfg!(socket_fault_injection)
    }

    /// Live `WindowsNamedPipe`s (one per connected or accepted socket
    /// over a Windows named pipe); always 0 elsewhere.
    pub(crate) fn named_pipe_live_count() -> usize {
        #[cfg(windows)]
        {
            crate::socket::windows_named_pipe::LIVE_COUNT
                .load(core::sync::atomic::Ordering::Relaxed)
        }
        #[cfg(not(windows))]
        {
            0
        }
    }

    /// Live `UpgradedDuplex`es (one per TLS socket over a JS stream).
    pub(crate) fn upgraded_duplex_live_count() -> usize {
        crate::socket::upgraded_duplex::LIVE_COUNT.load(core::sync::atomic::Ordering::Relaxed)
    }

    /// `sweepSocketTimers` of `bun:internal-for-testing`.
    pub(crate) fn sweep_socket_timers(cx: &mut JsScope<'_>, count: u16) -> JsResult<()> {
        let loop_ = uws::Loop::get();
        if loop_.internal_loop_data.is_iterating() {
            return Err(cx.global().throw(format_args!(
                "sweepSocketTimers() cannot be called from a socket timeout handler"
            )));
        }
        for _ in 0..count {
            // SAFETY: no sweep is running on the loop.
            unsafe { bun_uws_sys::loop_::us_internal_timer_sweep(loop_) };
        }
        Ok(())
    }

    pub(crate) fn clear_socket_faults(cx: &mut JsScope<'_>) -> JsResult<()> {
        #[cfg(socket_fault_injection)]
        {
            let _ = cx;
            bun_uws_sys::fault_inject::us_fault_clear_all();
            Ok(())
        }
        #[cfg(not(socket_fault_injection))]
        Err(cx.global().throw(format_args!(
            "socket fault injection was not compiled into this build (build with --socket-fault-injection=on)"
        )))
    }

    pub(crate) fn set_socket_fault(cx: &mut JsScope<'_>, rule: &SocketFaultRule) -> JsResult<bool> {
        jsc::mark_binding!();
        let global = cx.global();
        #[cfg(not(socket_fault_injection))]
        {
            let _ = rule;
            return Err(global.throw(format_args!(
                "socket fault injection was not compiled into this build (build with --socket-fault-injection=on)"
            )));
        }
        #[cfg(socket_fault_injection)]
        {
            use crate::generated_bindgen::socket_body::{
                SocketFaultAction as Action, SocketFaultErrno as Errno,
                SocketFaultSyscall as Syscall,
            };
            use bun_uws_sys::fault_inject as fi;

            let syscall: c_int = match rule.syscall {
                Syscall::Recv => fi::RECV,
                Syscall::Send => fi::SEND,
                Syscall::Writev => fi::WRITEV,
                Syscall::Sendmsg => fi::SENDMSG,
                Syscall::Recvmsg => fi::RECVMSG,
                Syscall::Connect => fi::CONNECT,
                Syscall::Accept => fi::ACCEPT,
                Syscall::SslLoopBuffer => fi::SSL_LOOP_BUFFER,
                Syscall::PollStart => fi::POLL_START,
                Syscall::SessionBuffer => fi::SESSION_BUFFER,
                Syscall::SslWrite => fi::SSL_WRITE,
                Syscall::ByteStreamBuffer => fi::BYTE_STREAM_BUFFER,
            };

            let action: c_int = match rule.action {
                Action::Errno => fi::ACTION_ERRNO,
                Action::Short => fi::ACTION_SHORT,
                Action::Zero => fi::ACTION_ZERO,
                Action::Excess => fi::ACTION_EXCESS,
                Action::None => fi::ACTION_NONE,
            };

            // "short" clamps a byte count, which only these have; arming it on any other syscall would silently never fire.
            if action == fi::ACTION_SHORT
                && syscall != fi::RECV
                && syscall != fi::SEND
                && syscall != fi::WRITEV
            {
                return Err(global.throw(format_args!(
                    "rule.action \"short\" is only supported for syscall \"recv\", \"send\" or \"writev\""
                )));
            }

            // "zero" only has meaning where the wrapper returns a byte count
            // (EOF / backpressure); connect returns errno and accept returns a
            // descriptor, so a zero there is stale errno or nonsense.
            if action == fi::ACTION_ZERO
                && !matches!(
                    syscall,
                    fi::RECV | fi::SEND | fi::WRITEV | fi::SENDMSG | fi::RECVMSG
                )
            {
                return Err(global.throw(format_args!(
                    "rule.action \"zero\" is only supported for syscall \"recv\", \"send\", \"writev\", \"sendmsg\" or \"recvmsg\""
                )));
            }

            if action == fi::ACTION_EXCESS && syscall != fi::SEND && syscall != fi::WRITEV {
                return Err(global.throw(format_args!(
                    "rule.action \"excess\" is only supported for syscall \"send\" or \"writev\""
                )));
            }

            let errno_value: c_int = match rule.error {
                None if action == fi::ACTION_ERRNO => {
                    return Err(global.throw(format_args!(
                        "rule.errno is required when action is \"errno\""
                    )));
                }
                None => 0,
                Some(Errno::Code(code)) => code,
                Some(Errno::Name(name)) => errno_by_name(name).ok_or_else(|| {
                    global.throw(format_args!(
                        "rule.errno: unknown errno name (use a numeric value or one of: ECONNRESET, EPIPE, ETIMEDOUT, ECONNREFUSED, EAGAIN, EWOULDBLOCK, EINTR, ENOBUFS, ENOMEM, EBADF, EINVAL, ENETUNREACH, EHOSTUNREACH, EPROTOTYPE)"
                    ))
                })?,
            };

            let clamp_bytes = rule.bytes.unwrap_or(0);
            // A 0-byte clamp makes recv()/send() length-0 syscalls, which read
            // back as EOF/backpressure — silently aliasing action "zero".
            if action == fi::ACTION_SHORT && clamp_bytes <= 0 {
                return Err(global.throw(format_args!(
                    "rule.bytes must be > 0 when action is \"short\""
                )));
            }

            // The buffers are allocations, not socket
            // operations: their hooks pass fd = -1, so a rule pinned to a
            // descriptor would arm and then silently never fire.
            let target_fd = rule.fd.unwrap_or(-1);
            let buffer = match syscall {
                fi::SSL_LOOP_BUFFER => Some("ssl_loop_buffer"),
                fi::SESSION_BUFFER => Some("session_buffer"),
                fi::BYTE_STREAM_BUFFER => Some("byte_stream_buffer"),
                _ => None,
            };
            if let Some(buffer) = buffer
                && target_fd != -1
            {
                return Err(global.throw(format_args!(
                    "rule.fd is not supported for syscall \"{buffer}\""
                )));
            }

            let rule = fi::UsFaultRule {
                action,
                errno_value,
                clamp_bytes,
                after_n_calls: rule.after.unwrap_or(0),
                repeat: rule.repeat.unwrap_or(1),
                target_fd,
            };

            // SAFETY: rule is a valid stack pointer for the duration of the call.
            unsafe { fi::us_fault_set(syscall, &rule) };
            Ok(true)
        }
    }

    #[cfg(socket_fault_injection)]
    fn errno_by_name(name: SocketFaultErrnoName) -> Option<c_int> {
        use SocketFaultErrnoName as Name;
        #[cfg(unix)]
        {
            Some(match name {
                Name::Econnreset => libc::ECONNRESET,
                Name::Epipe => libc::EPIPE,
                Name::Etimedout => libc::ETIMEDOUT,
                Name::Econnrefused => libc::ECONNREFUSED,
                Name::Eagain => libc::EAGAIN,
                Name::Ewouldblock => libc::EWOULDBLOCK,
                Name::Eintr => libc::EINTR,
                Name::Enobufs => libc::ENOBUFS,
                Name::Enomem => libc::ENOMEM,
                Name::Ebadf => libc::EBADF,
                Name::Einval => libc::EINVAL,
                Name::Enetunreach => libc::ENETUNREACH,
                Name::Ehostunreach => libc::EHOSTUNREACH,
                Name::Eprototype => libc::EPROTOTYPE,
                Name::Emfile => libc::EMFILE,
                Name::Eperm => libc::EPERM,
            })
        }
        #[cfg(windows)]
        {
            Some(match name {
                Name::Econnreset => 10054,
                Name::Epipe => 10054,
                Name::Etimedout => 10060,
                Name::Econnrefused => 10061,
                Name::Eagain => 10035,
                Name::Ewouldblock => 10035,
                Name::Eintr => 10004,
                Name::Enobufs => 10055,
                Name::Enomem => 10055,
                Name::Ebadf => 10009,
                Name::Einval => 10022,
                Name::Enetunreach => 10051,
                Name::Ehostunreach => 10065,
                Name::Eprototype => 10041,
                Name::Emfile | Name::Eperm => return None,
            })
        }
    }
}
