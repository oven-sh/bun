use core::cell::Cell;
use core::sync::atomic::{AtomicU64, Ordering};

use bun_core::Utf8Bytes;
use bun_jsc::bindgen::{self, Callable, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper};
use bun_jsc::{bun_string_jsc, js_threads};
use bun_uws::AnyWebSocket;
use bun_uws_sys::web_socket::{Burst, Event, UserData, WebSocketHandler};
use bun_uws_sys::{Opcode, SendStatus};
use bun_websocket::frame::MAX_CONTROL_PAYLOAD;

use crate::generated_bindgen::server::js_ServerWebSocket as js;
use crate::server::WebSocketServerHandler;
use crate::server::jsc::{
    self, ArrayBuffer, CommonAbortReason, JSGlobalObject, JSType, JSValue, JsError, JsRef,
    JsResult, PendingAbortSignal,
};
use crate::server::web_socket_outbox::{self, Message};
use crate::server::web_socket_server_context::HandlerFlags;
use crate::webcore::{Blob, BlobExt};

bun_output::declare_scope!(WebSocketServer, visible);

/// The JS type that `ws.binaryType` selects for binary messages, pings and pongs.
use crate::generated_bindgen::server::BinaryType;

// Stored inline in its JS wrapper, which `this_value` keeps alive while uWS has the address as the socket's user data.
//
// Every uws/JS callback into this socket can re-enter
// — `on_open` → `ws.cork(JS)` → `ws.close()` → `on_close` mutates `flags` /
// `this_value` of the SAME socket. A `&mut Self` receiver would alias under
// Stacked Borrows. Receivers therefore take `&self`; per-field interior
// mutability carries the writes.
pub(crate) struct ServerWebSocket {
    // Lives in `ServerConfig.websocket` for the server's lifetime.
    handler: bun_ptr::BackRef<WebSocketServerHandler>,
    pub(crate) this_value: JsRef,
    flags: SharedFlags,
    signal: Cell<Option<PendingAbortSignal>>,
}

/// The only field that other threads read. Relaxed: only the owner writes it, and the lock of the outbox gives the order.
struct SharedFlags(AtomicU64);

impl SharedFlags {
    #[inline]
    fn get(&self) -> Flags {
        Flags(self.0.load(Ordering::Relaxed))
    }
    #[inline]
    fn set(&self, flags: Flags) {
        self.0.store(flags.0, Ordering::Relaxed);
    }
}

// We pack the per-socket data into this struct below:
// closing:1, closed:1, ws_package:1, binary_type:3, full:1, packed_websocket_ptr:57
#[repr(transparent)]
#[derive(Copy, Clone)]
pub(crate) struct Flags(u64);

impl Flags {
    pub(crate) const UNOPENED: Self = Self(Self::CLOSED_BIT);
    /// Other threads can queue nothing more for it.
    const CLOSING_BIT: u64 = 1 << 0;
    const CLOSED_BIT: u64 = 1 << 1;
    const WS_PACKAGE_BIT: u64 = 1 << 2;
    const BINARY_TYPE_SHIFT: u32 = 3;
    const BINARY_TYPE_MASK: u64 = 0b111 << Self::BINARY_TYPE_SHIFT;
    /// A queued message has found it over its `backpressureLimit`, and it still is.
    const FULL_BIT: u64 = 1 << 6;
    const PTR_SHIFT: u32 = 7;
    const PTR_MASK: u64 = (1u64 << 57) - 1;

    #[inline]
    pub(crate) fn closed(self) -> bool {
        self.0 & Self::CLOSED_BIT != 0
    }
    #[inline]
    fn set_closed(&mut self, v: bool) {
        if v {
            self.0 |= Self::CLOSED_BIT;
        } else {
            self.0 &= !Self::CLOSED_BIT;
        }
    }
    /// Set on sockets that belong to the `ws` package ([`WsPackageSocket`]).
    #[inline]
    pub(crate) fn ws_package(self) -> bool {
        self.0 & Self::WS_PACKAGE_BIT != 0
    }
    #[inline]
    pub(crate) fn set_ws_package(&mut self) {
        self.0 |= Self::WS_PACKAGE_BIT;
    }
    #[inline]
    pub(crate) fn binary_type(self) -> BinaryType {
        match ((self.0 & Self::BINARY_TYPE_MASK) >> Self::BINARY_TYPE_SHIFT) as u8 {
            0 => BinaryType::Nodebuffer,
            1 => BinaryType::Arraybuffer,
            2 => BinaryType::Uint8array,
            3 => BinaryType::Blob,
            // Only `set_binary_type` writes this field, so any other value is memory corruption.
            n => unreachable!("invalid BinaryType {n}"),
        }
    }
    #[inline]
    pub(crate) fn set_binary_type(&mut self, v: BinaryType) {
        self.0 = (self.0 & !Self::BINARY_TYPE_MASK)
            | (((v as u8 as u64) << Self::BINARY_TYPE_SHIFT) & Self::BINARY_TYPE_MASK);
    }
    #[inline]
    fn packed_websocket_ptr(self) -> u64 {
        (self.0 >> Self::PTR_SHIFT) & Self::PTR_MASK
    }
    #[inline]
    fn set_packed_websocket_ptr(&mut self, v: u64) {
        self.0 = (self.0 & !(Self::PTR_MASK << Self::PTR_SHIFT))
            | ((v & Self::PTR_MASK) << Self::PTR_SHIFT);
    }
}

/// RFC 6455 §5.5.1: a Close frame's payload is a 2-byte code followed by the reason.
const MAX_CLOSE_REASON: usize = MAX_CONTROL_PAYLOAD - 2;

fn throw_control_frame_too_large(global: &JSGlobalObject, len: usize) -> JsError {
    let err = global.create_range_error_instance(format_args!(
        "The data size must not be greater than {} bytes. Received {} bytes.",
        MAX_CONTROL_PAYLOAD, len,
    ));
    global.throw_value(err)
}

/// Maps a uWS `SendStatus` to the JS-visible number contract shared by every
/// `ServerWebSocket` send-ish method (Backpressure → -1, Success → byte_len,
/// Dropped → 0) and emits the matching `WebSocketServer` debug log.
///
/// `len` is the **byte** length actually written.
#[inline]
pub(super) fn send_status_to_js(status: SendStatus, len: usize, op: &'static str) -> JSValue {
    match status {
        SendStatus::Backpressure => {
            bun_output::scoped_log!(WebSocketServer, "{}() backpressure ({} bytes)", op, len);
            JSValue::js_number(-1.0)
        }
        SendStatus::Success => {
            bun_output::scoped_log!(WebSocketServer, "{}() success ({} bytes)", op, len);
            JSValue::js_number(len as f64)
        }
        SendStatus::Dropped => {
            bun_output::scoped_log!(WebSocketServer, "{}() dropped ({} bytes)", op, len);
            JSValue::js_number(0.0)
        }
    }
}

/// Which message types a send or publish method accepts.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Accept {
    /// BufferSource and Blob are sent as binary. Everything else is stringified, except
    /// `undefined` and `null`, which throw.
    Any,
    /// Like `Any`, but `undefined` and `null` are stringified too. Used by `server.publish()`.
    AnyOrNullish,
    Text,
    Binary,
    /// Ping/pong payload: a string, BufferSource, Blob, or nothing.
    Control,
}

/// A converted message argument. Keeps the JS value that owns the bytes alive.
pub(super) enum Payload<'a> {
    Buffer(ArrayBuffer),
    /// One whose bytes are in memory.
    Blob(jsc::WrapperGuard<'a, Blob>),
    Empty,
    Text(jsc::JSStringView<'a>),
}

impl Payload<'_> {
    #[inline]
    pub(super) fn opcode(&self) -> Opcode {
        match self {
            Payload::Text(_) => Opcode::Text,
            Payload::Buffer(_) | Payload::Blob(_) | Payload::Empty => Opcode::Binary,
        }
    }

    #[inline]
    pub(super) fn bytes(&self) -> Utf8Bytes<'_> {
        match self {
            Payload::Buffer(buffer) => Utf8Bytes::Borrowed(buffer.slice()),
            Payload::Blob(blob) => Utf8Bytes::Borrowed(blob.shared_view()),
            Payload::Empty => Utf8Bytes::EMPTY,
            Payload::Text(view) => view.to_utf8(),
        }
    }
}

/// Converting an argument can run user JS that closes the socket or stops the
/// server, so every method converts all of its arguments before it reads native state.
#[inline]
pub(super) fn payload_from_js<'a, 'b: 'a>(
    global_this: &'a JSGlobalObject,
    fn_name: &'static str,
    message: JsLocal<'b>,
    accept: Accept,
) -> JsResult<Payload<'a>> {
    let value = message.to_js();
    if value.is_undefined_or_null() {
        match accept {
            Accept::Control => return Ok(Payload::Empty),
            Accept::Any => {
                return Err(
                    global_this.throw(format_args!("{fn_name} requires a non-empty message"))
                );
            }
            Accept::AnyOrNullish | Accept::Text | Accept::Binary => {}
        }
    }
    if accept != Accept::Text {
        if let Some(buffer) = value.as_array_buffer(global_this) {
            return Ok(Payload::Buffer(buffer));
        }
        if let Some(blob) = message.as_class_ref::<Blob>() {
            if blob.needs_to_read_file() || blob.is_s3() {
                return Err(global_this.throw(format_args!(
                    "{fn_name} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first"
                )));
            }
            return Ok(Payload::Blob(blob));
        }
    }
    let expected = match accept {
        Accept::Any | Accept::AnyOrNullish => None,
        Accept::Text | Accept::Control if value.is_string() => None,
        Accept::Text => Some("a string"),
        Accept::Binary => Some("a Blob or BufferSource"),
        Accept::Control => Some("a string, Blob, or BufferSource"),
    };
    if let Some(expected) = expected {
        return Err(global_this.throw(format_args!("{fn_name} expects {expected}")));
    }
    Ok(Payload::Text(value.to_js_string_view(global_this)?))
}

/// Topics must be non-empty strings. Exception: `publishText("")` returns 0 instead of throwing,
/// for backwards compatibility.
#[inline]
fn topic_from_js<'a>(
    global_this: &'a JSGlobalObject,
    fn_name: &'static str,
    value: JSValue,
    empty: EmptyTopic,
) -> JsResult<jsc::JSStringView<'a>> {
    if !value.is_string() {
        return Err(global_this.throw_invalid_argument_type_value(b"topic", b"string", value));
    }
    let topic = value.to_js_string_view(global_this)?;
    if topic.is_empty() && matches!(empty, EmptyTopic::Reject) {
        return Err(global_this.throw(format_args!("{fn_name} requires a non-empty topic name")));
    }
    Ok(topic)
}

#[derive(Clone, Copy)]
enum EmptyTopic {
    Reject,
    Allow,
}

#[inline]
fn compress_from_js(
    global_this: &JSGlobalObject,
    fn_name: &'static str,
    value: JSValue,
) -> JsResult<bool> {
    if value.is_undefined() {
        return Ok(false);
    }
    let Some(compress) = value.get_boolean() else {
        return Err(global_this.throw(format_args!("{fn_name} expects compress to be a boolean")));
    };
    Ok(compress)
}

/// Runs when `on_close` returns.
struct DowngradeOnClose<'a>(Option<&'a JsRef>);

impl Drop for DowngradeOnClose<'_> {
    fn drop(&mut self) {
        if let Some(this_value) = self.0 {
            // The `server` traced edge set in `init` must outlive this
            // wrapper: `self.handler` points into the server's allocation
            // and publish()/send() still work on closed sockets (#36788).
            this_value.downgrade();
        }
    }
}

impl ServerWebSocket {
    /// Returns `None` before `attach` and once the WebSocket is closed.
    #[inline]
    fn websocket(&self) -> Option<&AnyWebSocket> {
        let flags = self.flags.get();
        if flags.closed() {
            return None;
        }
        let ptr = flags.packed_websocket_ptr() as usize as *mut bun_uws::us_socket_t;
        // SAFETY: only `attach`, which stores `ptr`, clears `closed`, and the close handler sets it. A closed socket
        // is freed when a tick ends, and no tick ends under a caller.
        Some(unsafe { AnyWebSocket::from_us_socket(ptr) })
    }

    pub(crate) fn us_socket(&self) -> Option<*mut bun_uws::us_socket_t> {
        self.websocket().map(AnyWebSocket::us_socket)
    }

    /// R-2 helper: read-modify-write the packed `Flags` through `&self`.
    /// `Flags` is a `Copy` `u64` so the load/store pair is the same codegen as
    /// the old `&mut self` field write.
    #[inline]
    fn update_flags(&self, f: impl FnOnce(&mut Flags)) {
        let mut flags = self.flags.get();
        f(&mut flags);
        self.flags.set(flags);
    }

    /// The handler lives in `ServerConfig.websocket` for the server's lifetime;
    /// non-null while any `ServerWebSocket` exists. All `ServerWebSocket` state
    /// is interior-mutable (`Cell`), so the borrow tied to `&self`
    /// does not conflict with flag mutation.
    #[inline]
    fn handler(&self) -> &WebSocketServerHandler {
        self.handler.get()
    }

    /// A websocket event is dispatched inside the context of the script that gave the handlers:
    /// what a handler throws, and what the socket reports with no `error` handler, is that context's.
    #[inline]
    fn enter_handlers_context(&self) -> bun_jsc::virtual_machine::ContextScope<'_> {
        self.handler().vm().enter_context(self.handler().context)
    }

    /// With threads, in front of a write. Another thread gets the result of queueing it.
    #[inline(never)]
    fn queue_or_flush(
        &self,
        this_value: JSValue,
        global_this: &JSGlobalObject,
        topic: Option<&[u8]>,
        payload: &[u8],
        opcode: Opcode,
        compress: bool,
    ) -> JsResult<Option<JSValue>> {
        if !this_value.belongs_to_another_thread() {
            self.flush_outbox();
            return Ok(None);
        }
        // `WsPackageSocket::on_close` does not flush.
        if self.flags.get().ws_package() {
            this_value.throw_belongs_to_another_thread(global_this)?;
        }
        let Some(server) = js::server_get_cached(this_value) else {
            return Ok(Some(JSValue::js_number(0.0)));
        };
        let _alive = bun_jsc::EnsureStillAlive(this_value);
        let message = Message {
            socket: Some(bun_ptr::BackRef::new(self)),
            topic,
            payload,
            opcode,
            compress,
        };
        web_socket_outbox::enqueue(global_this, server, &message).map(Some)
    }

    #[inline]
    fn flush_outbox(&self) {
        if js_threads::enabled()
            && let Some(server) = self.js_value().and_then(js::server_get_cached)
        {
            web_socket_outbox::flush(server);
        }
    }

    /// After this, the outbox never points to this socket.
    #[inline]
    fn stop_taking_messages(&self) {
        if js_threads::enabled()
            && let Some(server) = self.js_value().and_then(js::server_get_cached)
        {
            web_socket_outbox::flush_for_closing(server, || {
                self.update_flags(|f| f.0 |= Flags::CLOSING_BIT);
            });
        }
    }

    pub(super) fn takes_messages(&self) -> bool {
        self.flags.get().0 & (Flags::CLOSING_BIT | Flags::CLOSED_BIT) == 0
    }

    pub(super) fn is_full(&self) -> bool {
        self.flags.get().0 & Flags::FULL_BIT != 0
    }

    pub(super) fn write_queued(
        &self,
        burst: &mut Burst<'_>,
        payload: &[u8],
        opcode: Opcode,
        compress: bool,
    ) {
        let Some(ws) = self.websocket() else {
            return;
        };
        burst.will_send(ws, payload.len());
        if ws.send_past_limit(payload, opcode, compress) && ws.is_over_backpressure_limit() {
            self.update_flags(|f| f.0 |= Flags::FULL_BIT);
        }
    }

    /// `None` if it publishes through the app: it is closed, or the server set `publishToSelf`.
    #[inline]
    pub(super) fn excluded_publisher(&self) -> Option<&AnyWebSocket> {
        self.websocket()
            .filter(|_| !self.handler().flags.contains(HandlerFlags::PUBLISH_TO_SELF))
    }

    /// `send` / `sendText` / `sendBinary`
    #[inline]
    fn send_message(
        &self,
        this_value: JSValue,
        global_this: &JSGlobalObject,
        message_value: JsLocal<'_>,
        compress_value: JSValue,
        fn_name: &'static str,
        accept: Accept,
    ) -> JsResult<JSValue> {
        // A closed socket ignores the call, whatever the arguments are. A `close` handler that
        // passes `undefined` here must not throw.
        if self.is_closed() {
            return Ok(JSValue::js_number(0.0));
        }
        let compress = compress_from_js(global_this, fn_name, compress_value)?;
        let payload = payload_from_js(global_this, fn_name, message_value, accept)?;
        let bytes = payload.bytes();

        if js_threads::enabled()
            && let Some(result) = self.queue_or_flush(
                this_value,
                global_this,
                None,
                bytes.slice(),
                payload.opcode(),
                compress,
            )?
        {
            return Ok(result);
        }
        let Some(ws) = self.websocket() else {
            bun_output::scoped_log!(WebSocketServer, "{}() closed", fn_name);
            return Ok(JSValue::js_number(0.0));
        };
        Ok(send_status_to_js(
            ws.send(bytes.slice(), payload.opcode(), compress),
            bytes.len(),
            fn_name,
        ))
    }

    /// Backs the `ws` package's `sendWebSocketFrame`. The caller picks the opcode (0 is a
    /// continuation frame) and `fin`.
    pub(crate) fn send_frame(
        &self,
        global_this: &JSGlobalObject,
        data: JsLocal<'_>,
        opcode: Opcode,
        fin: bool,
        compress: bool,
    ) -> JsResult<JSValue> {
        let payload = payload_from_js(global_this, "send", data, Accept::Any)?;
        let bytes = payload.bytes();

        let Some(ws) = self.websocket() else {
            return Ok(JSValue::js_number(0.0));
        };
        Ok(send_status_to_js(
            ws.send_frame(bytes.slice(), opcode, compress, fin),
            bytes.len(),
            "send",
        ))
    }

    /// `ping` / `pong`
    #[inline]
    fn send_control(
        &self,
        this_value: JSValue,
        global_this: &JSGlobalObject,
        data: JsLocal<'_>,
        fn_name: &'static str,
        opcode: Opcode,
    ) -> JsResult<JSValue> {
        if self.is_closed() {
            return Ok(JSValue::js_number(0.0));
        }
        let payload = payload_from_js(global_this, fn_name, data, Accept::Control)?;
        let bytes = payload.bytes();
        if bytes.len() > MAX_CONTROL_PAYLOAD {
            return Err(throw_control_frame_too_large(global_this, bytes.len()));
        }

        if js_threads::enabled()
            && let Some(result) =
                self.queue_or_flush(this_value, global_this, None, bytes.slice(), opcode, false)?
        {
            return Ok(result);
        }
        let Some(ws) = self.websocket() else {
            return Ok(JSValue::js_number(0.0));
        };
        Ok(send_status_to_js(
            ws.send(bytes.slice(), opcode, false),
            bytes.len(),
            fn_name,
        ))
    }

    /// `publish` / `publishText` / `publishBinary`
    #[inline]
    fn publish_message(
        &self,
        this_value: JSValue,
        global_this: &JSGlobalObject,
        topic_value: JSValue,
        message_value: JsLocal<'_>,
        compress_value: JSValue,
        fn_name: &'static str,
        accept: Accept,
    ) -> JsResult<JSValue> {
        let empty = if matches!(accept, Accept::Text) {
            EmptyTopic::Allow
        } else {
            EmptyTopic::Reject
        };
        let topic_view = topic_from_js(global_this, fn_name, topic_value, empty)?;
        let topic = topic_view.to_utf8();
        let compress = compress_from_js(global_this, fn_name, compress_value)?;
        let payload = payload_from_js(global_this, fn_name, message_value, accept)?;
        let bytes = payload.bytes();
        if topic_view.is_empty() {
            return Ok(JSValue::js_number(0.0));
        }

        if js_threads::enabled()
            && let Some(result) = self.queue_or_flush(
                this_value,
                global_this,
                Some(topic.slice()),
                bytes.slice(),
                payload.opcode(),
                compress,
            )?
        {
            return Ok(result);
        }
        let Some(app) = self.handler().app.get() else {
            bun_output::scoped_log!(WebSocketServer, "{}() closed", fn_name);
            return Ok(JSValue::js_number(0.0));
        };
        let status = if let Some(ws) = self.excluded_publisher() {
            ws.publish(topic.slice(), bytes.slice(), payload.opcode(), compress)
        } else {
            app.publish(topic.slice(), bytes.slice(), payload.opcode(), compress)
        };
        Ok(send_status_to_js(status, bytes.len(), fn_name))
    }

    /// `subscribe` / `unsubscribe` / `isSubscribed`
    #[inline]
    fn topic_dispatch(
        &self,
        global_this: &JSGlobalObject,
        topic: JSValue,
        fn_name: &'static str,
        op: impl FnOnce(&AnyWebSocket, &[u8]) -> bool,
    ) -> JsResult<bool> {
        if self.is_closed() {
            return Ok(false);
        }
        let topic = topic_from_js(global_this, fn_name, topic, EmptyTopic::Reject)?;

        self.flush_outbox();
        let Some(ws) = self.websocket() else {
            return Ok(false);
        };
        Ok(op(ws, topic.to_utf8().slice()))
    }

    /// Initialize a ServerWebSocket with the given handler, data value, signal, and flags.
    pub(crate) fn init(
        handler: &WebSocketServerHandler,
        data_value: JSValue,
        signal: Option<PendingAbortSignal>,
        flags: Flags,
    ) -> JsWrapper<'_, Self> {
        let global_object = handler.global_object();
        let this_value = ServerWebSocket {
            handler: bun_ptr::BackRef::new(handler),
            this_value: JsRef::empty(),
            flags: SharedFlags(AtomicU64::new(flags.0)),
            signal: Cell::new(signal),
        }
        .into_js_wrapper(global_object);
        let js_value = this_value.to_js();
        this_value.set_js_ref_strong(global_object);
        js::data_set_cached(js_value, global_object, data_value);
        // Both callers bail out when `handler.server.is_none()`,
        // so this is normally `Some`; keep the `and_then` as
        // defense-in-depth (option getters between that guard and here can
        // re-enter JS and `stop(true)`, and `js_value_for_dispatch` returns
        // `None` once the wrapper is finalized or the VM's script gate has
        // closed).
        if let Some(server_js) = handler.server.get().and_then(|s| s.js_value_for_dispatch()) {
            js::server_set_cached(js_value, global_object, server_js);
        }
        this_value
    }

    /// `init` for a `ws` package socket. `handler` holds the package's callbacks, which are
    /// called with `websocket` as `this`.
    pub(crate) fn init_for_ws_package(
        handler: &WebSocketServerHandler,
        websocket: JSValue,
    ) -> JsWrapper<'_, Self> {
        let mut flags = Flags::UNOPENED;
        flags.set_ws_package();
        Self::init(handler, websocket, None, flags)
    }

    /// The JS wrapper. `None` once the socket has closed and the wrapper was collected.
    pub(crate) fn js_value(&self) -> Option<JSValue> {
        self.this_value.try_get()
    }

    /// Undoes `init` when uWS rejects the upgrade. Neither `on_open` nor `on_close` runs for
    /// such a socket.
    pub(crate) fn discard_unopened(&self) {
        self.signal.set(None);
        self.this_value.downgrade();
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let Some(ws) = self.websocket() else {
            return 0;
        };
        ws.memory_cost()
    }

    /// Stores the uWS socket pointer and increments the server's open WebSocket count.
    fn attach(&self, ws: &AnyWebSocket) {
        self.update_flags(|f| {
            f.set_packed_websocket_ptr(ws.us_socket() as usize as u64);
            f.set_closed(false);
        });
        // Live-socket accounting lives on the server (`Cell`), reached
        // through the type-erased backref so the shared `&Handler` suffices.
        if let Some(server) = self.handler().server.get() {
            server.on_websocket_opened();
        }
    }

    /// R-2 (noalias re-entrancy): `&self`, NOT `&mut self`. `ws.cork(...)`
    /// re-enters JS which can `ws.close()` / `ws.send()` on this same socket
    /// via the JS wrapper, flipping `flags.closed`. All state lives
    /// behind `Cell`, so the re-entrant frame's writes are visible
    /// here without aliasing a `noalias` borrow. `handler`/`vm`/`global_object`
    /// are detached `&'a` borrows of the server config (a separate allocation),
    /// so they may legally span the call.
    fn on_open(&self, ws: &AnyWebSocket) -> JsResult<()> {
        bun_output::scoped_log!(WebSocketServer, "OnOpen");
        self.attach(ws);

        let handler = self.handler();
        let vm = handler.vm();
        let server = handler.server.get();
        let global_object = handler.global_object();
        let on_open_handler = handler.on_open;
        let on_error = handler.on_error;

        if on_open_handler.is_empty_or_undefined_or_null() {
            return Ok(());
        }

        let this_value = self.js_value().unwrap_or(JSValue::UNDEFINED);
        let args = [this_value];

        let _loop_guard = vm.enter_event_loop_scope();

        if let Err(e) = call_corked(
            ws,
            global_object,
            on_open_handler,
            JSValue::UNDEFINED,
            &args,
        ) {
            let err_value = global_object.take_error(e);
            bun_output::scoped_log!(WebSocketServer, "onOpen exception");

            let mut closed_here = false;
            self.stop_taking_messages();
            if let Some(ws) = self.websocket() {
                self.update_flags(|f| f.set_closed(true));
                // we un-gracefully close the connection if there was an exception
                // we don't want any event handlers to fire after this for anything other than error()
                // https://github.com/oven-sh/bun/issues/1480
                // (`close()` re-enters `on_close`, which skips its own
                // accounting because the closed flag is already set.)
                ws.close();
                closed_here = true;
            }

            let handled =
                handler.run_error_callback(on_error, global_object, this_value, err_value);
            if closed_here {
                if let Some(server) = server {
                    // May run the idle pass; no `&Handler` borrow is live here.
                    server.on_websocket_closed();
                }
            }
            return handled;
        }
        Ok(())
    }

    /// `&self` for the same noalias-reentry reason as `on_open` (R-2).
    fn on_message(&self, ws: &AnyWebSocket, message: &[u8], opcode: Opcode) -> JsResult<()> {
        bun_output::scoped_log!(
            WebSocketServer,
            "onMessage({}): {}",
            opcode as u8,
            bstr::BStr::new(message)
        );
        let on_message_handler = self.handler().on_message;
        let on_error = self.handler().on_error;
        if on_message_handler.is_empty_or_undefined_or_null() {
            return Ok(());
        }
        let global_object = self.handler().global_object();
        // This is the start of a task.
        let vm = self.handler().vm();

        let _loop_guard = vm.enter_event_loop_scope();

        let data = match opcode {
            Opcode::Text => bun_string_jsc::create_utf8_for_js(global_object, message),
            Opcode::Binary => self.binary_to_js(global_object, message),
            _ => unreachable!(),
        };
        let data = match data {
            Ok(data) => data,
            Err(e) => {
                // Copying the message for the handler failed. Close the connection instead of
                // silently dropping a message.
                let err_value = global_object.take_error(e);
                if err_value.is_termination_exception() {
                    return Err(e);
                }
                // Without an `error` handler, only the 1011 close reports the failure. An uncaught
                // exception would exit the process.
                let reported = if on_error.is_empty_or_undefined_or_null() {
                    Ok(())
                } else {
                    self.handler().run_error_callback(
                        on_error,
                        global_object,
                        self.js_value().unwrap_or(JSValue::UNDEFINED),
                        err_value,
                    )
                };
                if !self.is_closed() {
                    ws.fail_out_of_memory();
                }
                return reported;
            }
        };
        let arguments = [self.js_value().unwrap_or(JSValue::UNDEFINED), data];

        let result = match call_corked(
            ws,
            global_object,
            on_message_handler,
            JSValue::UNDEFINED,
            &arguments,
        ) {
            Ok(result) => result,
            Err(e) => {
                let err_value = global_object.take_error(e);
                return self.handler().run_error_callback(
                    on_error,
                    global_object,
                    arguments[0],
                    err_value,
                );
            }
        };

        if let Some(promise) = result.as_any_promise() {
            match promise.status() {
                jsc::js_promise::Status::Rejected => {
                    // Value discarded; the side
                    // effect (JSC__JSPromise__result) conditionally sets
                    // `isHandledFlag` so this doesn't surface as an
                    // unhandledRejection.
                    let _ = promise.result(global_object.vm());
                    return Ok(());
                }
                _ => {}
            }
        }
        Ok(())
    }

    #[inline]
    pub(crate) fn is_closed(&self) -> bool {
        self.flags.get().closed()
    }

    /// `&self` for the same noalias-reentry reason as `on_open` (R-2).
    fn on_drain(&self, ws: &AnyWebSocket) -> JsResult<()> {
        bun_output::scoped_log!(WebSocketServer, "onDrain");
        let handler = self.handler();
        let vm = handler.vm();
        if self.is_closed() {
            return Ok(());
        }

        if self.is_full() && !ws.is_over_backpressure_limit() {
            self.update_flags(|f| f.0 &= !Flags::FULL_BIT);
        }

        let on_drain = handler.on_drain;
        let on_error = handler.on_error;
        if !on_drain.is_empty() {
            let global_object = handler.global_object();

            let args = [self.js_value().unwrap_or(JSValue::UNDEFINED)];
            let _loop_guard = vm.enter_event_loop_scope();
            if let Err(e) = call_corked(ws, global_object, on_drain, JSValue::UNDEFINED, &args) {
                let err_value = global_object.take_error(e);
                handler.run_error_callback(on_error, global_object, args[0], err_value)?;
            }
        }
        Ok(())
    }

    fn binary_to_js(&self, global_this: &JSGlobalObject, data: &[u8]) -> JsResult<JSValue> {
        match self.flags.get().binary_type() {
            BinaryType::Nodebuffer => ArrayBuffer::create_buffer(global_this, data),
            BinaryType::Uint8array => {
                ArrayBuffer::create::<{ JSType::Uint8Array }>(global_this, data)
            }
            BinaryType::Arraybuffer => {
                ArrayBuffer::create::<{ JSType::ArrayBuffer }>(global_this, data)
            }
            BinaryType::Blob => {
                let mut bytes = Vec::new();
                if bytes.try_reserve_exact(data.len()).is_err() {
                    return Err(bun_jsc::JsError::OutOfMemory);
                }
                bytes.extend_from_slice(data);
                Ok(Blob::init(bytes).into_js(global_this))
            }
        }
    }

    fn on_ping(&self, _ws: &AnyWebSocket, data: &[u8]) -> JsResult<()> {
        self.on_ping_or_pong("onPing", self.handler().on_ping, data)
    }

    fn on_pong(&self, _ws: &AnyWebSocket, data: &[u8]) -> JsResult<()> {
        self.on_ping_or_pong("onPong", self.handler().on_pong, data)
    }

    /// `&self` for the same noalias-reentry reason as `on_open` (R-2).
    fn on_ping_or_pong(&self, name: &'static str, cb: JSValue, data: &[u8]) -> JsResult<()> {
        bun_output::scoped_log!(WebSocketServer, "{}: {}", name, bstr::BStr::new(data));
        let handler = self.handler();
        let on_error = handler.on_error;
        if cb.is_empty_or_undefined_or_null() {
            return Ok(());
        }
        let global_this = handler.global_object();

        // This is the start of a task.
        let _loop_guard = handler.vm().enter_event_loop_scope();

        let data = self.binary_to_js(global_this, data)?;
        let args = [self.js_value().unwrap_or(JSValue::UNDEFINED), data];
        if let Err(e) = cb.call(global_this, JSValue::UNDEFINED, &args) {
            let err = global_this.take_error(e);
            bun_output::scoped_log!(WebSocketServer, "{} error", name);
            handler.run_error_callback(on_error, global_this, args[0], err)?;
        }
        Ok(())
    }

    /// `&self` for the same noalias-reentry reason as `on_open` (R-2).
    /// Re-entrant `ws.close()` from the close handler routes through the same
    /// `SharedFlags` / `JsRef`, so no `noalias` view is invalidated.
    fn on_close(&self, _ws: &AnyWebSocket, code: i32, message: &[u8]) -> JsResult<()> {
        bun_output::scoped_log!(WebSocketServer, "onClose");
        // TODO: Can this called inside finalize?
        let handler = self.handler();
        // Copy the erased server handle out now: the guard below runs after
        // every `handler` borrow has expired, and `on_websocket_closed` may
        // form `&mut NewServer` (which owns the handler storage) to run the
        // idle pass when this was the last live socket.
        let server = handler.server.get();
        let was_closed = self.is_closed();
        self.update_flags(|f| f.set_closed(true));
        self.stop_taking_messages();
        // Whoever set the closed flag owns the decrement; close()/terminate()
        // and on_open's error path each decrement themselves when they flip it.
        scopeguard::defer! {
            if !was_closed {
                if let Some(server) = server {
                    server.on_websocket_closed();
                }
            }
        }

        let was_not_empty = self.this_value.is_not_empty();
        let cached_this = self.js_value().unwrap_or(JSValue::UNDEFINED);
        let _downgrade = DowngradeOnClose(was_not_empty.then_some(&self.this_value));
        let signal = self.signal.take();

        let vm = handler.vm();

        // on_open's error branch closes the socket, landing here nested with
        // the termination from its handler still pending: it belongs to that
        // frame, so this dispatch neither enters JS over it nor claims it.
        if handler.global_object().has_exception() {
            if let Some(sig) = &signal
                && handler.global_object().has_pending_termination_exception()
            {
                sig.signal(handler.global_object(), CommonAbortReason::ConnectionClosed);
            }
            return Ok(());
        }

        // Copy to a stack local before `sig.signal()` re-enters JS: a GC
        // between the test and the `.call(...)` could otherwise collect it.
        let on_close_handler = handler.on_close;
        let on_error = handler.on_error;
        if !on_close_handler.is_empty_or_undefined_or_null() {
            let global_object = handler.global_object();

            let _loop_guard = vm.enter_event_loop_scope();

            if let Some(sig) = &signal {
                if !sig.aborted() {
                    sig.signal(handler.global_object(), CommonAbortReason::ConnectionClosed);
                }
            }
            if global_object.has_exception() {
                return Ok(());
            }

            let message_js = match bun_string_jsc::create_utf8_for_js(global_object, message) {
                Ok(v) => v,
                Err(e) => {
                    let err = global_object.take_error(e);
                    bun_output::scoped_log!(
                        WebSocketServer,
                        "onClose error (message) {}",
                        was_not_empty
                    );
                    return handler.run_error_callback(on_error, global_object, cached_this, err);
                }
            };

            let call_args = [cached_this, JSValue::js_number(code as f64), message_js];
            if let Err(e) = on_close_handler.call(global_object, JSValue::UNDEFINED, &call_args) {
                let err = global_object.take_error(e);
                bun_output::scoped_log!(WebSocketServer, "onClose error {}", was_not_empty);
                return handler.run_error_callback(on_error, global_object, cached_this, err);
            }
        } else if let Some(sig) = &signal {
            let _loop_guard = vm.enter_event_loop_scope();

            if !sig.aborted() {
                sig.signal(handler.global_object(), CommonAbortReason::ConnectionClosed);
            }
        }
        Ok(())
    }

    pub(crate) fn constructor<'a>(heap: &JsHeap<'a>) -> bindgen::Result<'a, Self> {
        Err(heap.error(format_args!("Cannot construct ServerWebSocket")))
    }

    pub(crate) fn publish(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        topic: JsLocal<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.publish_message(
            this_value.to_js(),
            cx.global(),
            topic.to_js(),
            data,
            compress.to_js(),
            "publish",
            Accept::Any,
        )
    }

    pub(crate) fn publish_text(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        topic: JsLocal<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.publish_message(
            this_value.to_js(),
            cx.global(),
            topic.to_js(),
            data,
            compress.to_js(),
            "publishText",
            Accept::Text,
        )
    }

    pub(crate) fn publish_binary(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        topic: JsLocal<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.publish_message(
            this_value.to_js(),
            cx.global(),
            topic.to_js(),
            data,
            compress.to_js(),
            "publishBinary",
            Accept::Binary,
        )
    }

    pub(crate) fn cork(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        callback: JsLocal<'_, Callable>,
    ) -> JsResult<JSValue> {
        let global_this = cx.global();
        let this_value = this_value.to_js();
        let callback = callback.to_js();

        let Some(ws) = self.websocket() else {
            return callback.call(global_this, this_value, &[this_value]);
        };
        call_corked(ws, global_this, callback, this_value, &[this_value])
    }

    pub(crate) fn send(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.send_message(
            this_value.to_js(),
            cx.global(),
            data,
            compress.to_js(),
            "send",
            Accept::Any,
        )
    }

    pub(crate) fn send_text(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.send_message(
            this_value.to_js(),
            cx.global(),
            data,
            compress.to_js(),
            "sendText",
            Accept::Text,
        )
    }

    pub(crate) fn send_binary(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        compress: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.send_message(
            this_value.to_js(),
            cx.global(),
            data,
            compress.to_js(),
            "sendBinary",
            Accept::Binary,
        )
    }

    pub(crate) fn ping(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.send_control(this_value.to_js(), cx.global(), data, "ping", Opcode::Ping)
    }

    pub(crate) fn pong(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.send_control(this_value.to_js(), cx.global(), data, "pong", Opcode::Pong)
    }

    pub(crate) fn get_ready_state(&self) -> i32 {
        bun_output::scoped_log!(WebSocketServer, "getReadyState()");

        if self.is_closed() {
            return 3;
        }

        1
    }

    // R-2: `&self` — `websocket().end()` synchronously dispatches `on_close`
    // on this same socket; a `&mut self` here would alias.
    pub(crate) fn close(
        &self,
        cx: &mut JsScope<'_>,
        code: JsLocal<'_>,
        reason: JsLocal<'_>,
    ) -> JsResult<()> {
        let global_this = cx.global();
        let (code, reason) = (code.to_js(), reason.to_js());
        bun_output::scoped_log!(WebSocketServer, "close()");

        if self.is_closed() {
            return Ok(());
        }

        let code: i32 = if code.is_undefined() {
            1000
        } else if code.is_number() {
            code.coerce_to_i32(global_this)?
        } else {
            return Err(global_this.throw_invalid_arguments(format_args!(
                "close requires a numeric code or undefined"
            )));
        };
        let reason: Utf8Bytes = if reason.is_undefined() {
            Utf8Bytes::EMPTY
        } else {
            reason.to_utf8(global_this)?
        };
        let reason = bun_core::strings::truncate_to_char_boundary(reason.slice(), MAX_CLOSE_REASON);

        self.stop_taking_messages();
        let Some(ws) = self.websocket() else {
            return Ok(());
        };

        if self.flags.get().ws_package() {
            // Only send the Close frame. The socket stays open until `on_close`.
            ws.end(code, reason);
            return Ok(());
        }

        // Copy the server backref BEFORE end(): on_close re-enters and the
        // user's close handler may call stop(true), which clears handler.server.
        let server = self.handler().server.get();
        self.update_flags(|f| f.set_closed(true));
        ws.end(code, reason);
        // on_close re-entered with was_closed=true so it skipped the
        // accounting; balance the count here.
        if let Some(server) = server {
            server.on_websocket_closed();
        }
        Ok(())
    }

    // R-2: `&self` — `websocket().close()` synchronously dispatches `on_close`.
    pub(crate) fn terminate(&self, _: &mut JsScope<'_>) {
        bun_output::scoped_log!(WebSocketServer, "terminate()");

        self.stop_taking_messages();
        let Some(ws) = self.websocket() else {
            return;
        };

        // Copy the server backref BEFORE close(): on_close re-enters and the
        // user's close handler may call stop(true), which clears handler.server.
        let server = self.handler().server.get();
        self.update_flags(|f| f.set_closed(true));
        ws.close();
        // on_close re-entered with was_closed=true so it skipped the
        // accounting; balance the count here.
        if let Some(server) = server {
            server.on_websocket_closed();
        }
    }

    pub(crate) fn get_binary_type(&self) -> BinaryType {
        bun_output::scoped_log!(WebSocketServer, "getBinaryType()");

        self.flags.get().binary_type()
    }

    pub(crate) fn set_binary_type(&self, value: BinaryType) {
        bun_output::scoped_log!(WebSocketServer, "setBinaryType()");

        self.update_flags(|f| f.set_binary_type(value));
    }

    pub(crate) fn get_buffered_amount(&self) -> usize {
        bun_output::scoped_log!(WebSocketServer, "getBufferedAmount()");

        self.flush_outbox();
        let Some(ws) = self.websocket() else {
            return 0;
        };

        ws.get_buffered_amount()
    }

    pub(crate) fn subscribe(&self, cx: &mut JsScope<'_>, topic: JsLocal<'_>) -> JsResult<bool> {
        self.topic_dispatch(
            cx.global(),
            topic.to_js(),
            "subscribe",
            AnyWebSocket::subscribe,
        )
    }

    pub(crate) fn unsubscribe(&self, cx: &mut JsScope<'_>, topic: JsLocal<'_>) -> JsResult<bool> {
        self.topic_dispatch(
            cx.global(),
            topic.to_js(),
            "unsubscribe",
            AnyWebSocket::unsubscribe,
        )
    }

    pub(crate) fn is_subscribed(&self, cx: &mut JsScope<'_>, topic: JsLocal<'_>) -> JsResult<bool> {
        self.topic_dispatch(
            cx.global(),
            topic.to_js(),
            "isSubscribed",
            AnyWebSocket::is_subscribed,
        )
    }

    pub(crate) fn get_subscriptions(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global_this = cx.global();
        let Some(ws) = self.websocket() else {
            return JSValue::create_empty_array(global_this, 0);
        };

        ws.subscriptions(|topics| {
            JSValue::create_array_from_iter(global_this, topics, |topic| {
                bun_string_jsc::create_utf8_for_js(global_this, topic)
            })
        })
    }

    pub(crate) fn pause(&self) {
        if let Some(ws) = self.websocket() {
            ws.pause();
        }
    }

    pub(crate) fn resume(&self) {
        if let Some(ws) = self.websocket() {
            ws.resume();
        }
    }

    pub(crate) fn get_is_paused(&self) -> bool {
        self.websocket().is_some_and(AnyWebSocket::is_paused)
    }

    pub(crate) fn get_remote_address(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let Some(ws) = self.websocket() else {
            return Ok(JSValue::UNDEFINED);
        };

        let mut buf = [0u8; 64];
        let mut text_buf = [0u8; 512];

        let Some(address_bytes) = ws.get_remote_address(&mut buf) else {
            return Ok(JSValue::UNDEFINED);
        };
        // `format_ip` strips trailing `:port` and `[..]`. Use `SocketAddr{V4,V6}` so
        // `format_ip`'s strip logic sees the expected `addr:port` / `[addr]:port`
        // shape — passing a bare `IpAddr` would corrupt IPv6 (no brackets/port,
        // so the rfind(':') strip eats the last hextet).
        let address: std::net::SocketAddr = if let Some(&v4) = address_bytes.as_array::<4>() {
            std::net::SocketAddrV4::new(v4.into(), 0).into()
        } else if let Some(&v6) = address_bytes.as_array::<16>() {
            std::net::SocketAddrV6::new(v6.into(), 0, 0, 0).into()
        } else {
            return Ok(JSValue::UNDEFINED);
        };
        let text = bun_core::fmt::format_ip(&address, &mut text_buf).expect("unreachable");
        bun_string_jsc::create_utf8_for_js(cx.global(), text)
    }
}

// Delegate straight to the inherent methods above.
impl WebSocketHandler for ServerWebSocket {
    // `fold` reports an exception that a handler left pending.
    #[inline(always)]
    fn on_event(this: UserData<'_, Self>, ws: &AnyWebSocket, event: Event<'_>) {
        let _context = this.enter_handlers_context();
        crate::dispatch::fold(match event {
            Event::Open => this.on_open(ws),
            Event::Message(message, opcode) => this.on_message(ws, message, opcode),
            Event::Drain => this.on_drain(ws),
            Event::Ping(message) => this.on_ping(ws, message),
            Event::Pong(message) => this.on_pong(ws, message),
            Event::Close(code, message) => this.on_close(ws, code, message),
        });
    }
}

/// uWS callbacks for a `ws` package socket. Handlers are called with the `data` value (the
/// package's WebSocket) as `this`, and payloads are Buffers. There's no `open` handler because
/// the upgrade call returns the socket.
#[repr(transparent)]
pub(crate) struct WsPackageSocket(ServerWebSocket);

impl WsPackageSocket {
    /// Anything `callback` throws becomes an uncaught exception.
    fn call<const N: usize>(
        &self,
        callback: JSValue,
        args: impl FnOnce(&JSGlobalObject) -> JsResult<[JSValue; N]>,
    ) -> JsResult<()> {
        let socket = &self.0;
        let Some(this_value) = socket.js_value() else {
            return Ok(());
        };
        if callback.is_empty_or_undefined_or_null() {
            return Ok(());
        }
        let handler = socket.handler();
        let global_object = handler.global_object();

        // This is the start of a task.
        let _loop_guard = handler.vm().enter_event_loop_scope();

        let args = args(global_object)?;
        let websocket = js::data_get_cached(this_value).unwrap_or(JSValue::UNDEFINED);
        let result = match socket.websocket() {
            None => callback.call(global_object, websocket, &args),
            Some(ws) => call_corked(ws, global_object, callback, websocket, &args),
        };
        if let Err(e) = result {
            let err = global_object.take_error(e);
            return handler.run_error_callback(JSValue::ZERO, global_object, this_value, err);
        }
        Ok(())
    }

    /// `code` is the peer's close code (1005 for an empty Close frame), 1006 if the connection
    /// ended without a Close frame, or a negated `Failure::for_ws_package` with details in
    /// `message`.
    fn on_close(&self, code: i32, message: &[u8]) -> JsResult<()> {
        let socket = &self.0;
        let handler = socket.handler();
        // `on_websocket_closed` may run the idle pass, which clears `handler.server`.
        let server = handler.server.get();
        let was_closed = socket.is_closed();
        socket.update_flags(|f| f.set_closed(true));

        let result = if handler.global_object().has_exception() {
            Ok(())
        } else {
            self.call(handler.on_close, |global| {
                Ok([
                    JSValue::js_number(f64::from(code)),
                    ArrayBuffer::create_buffer(global, message)?,
                ])
            })
        };

        socket.this_value.downgrade();
        // If `terminate()` already set the flag, it does its own accounting.
        if !was_closed && let Some(server) = server {
            server.on_websocket_closed();
        }
        result
    }

    #[inline(always)]
    fn on_message(&self, ws: &AnyWebSocket, message: &[u8], opcode: Opcode) -> JsResult<()> {
        let global = self.0.handler().global_object();
        let buffer = match ArrayBuffer::create_buffer(global, message) {
            Ok(buffer) => buffer,
            Err(e) => {
                // Same as `ServerWebSocket::on_message`. `ws.ts` turns the close into the socket's 'error' event.
                if global.take_error(e).is_termination_exception() {
                    return Err(e);
                }
                ws.fail_out_of_memory();
                return Ok(());
            }
        };
        self.call(self.0.handler().on_message, |_| {
            Ok([buffer, JSValue::js_boolean(opcode == Opcode::Binary)])
        })
    }

    /// Runs `callback` for an event and folds any exception the handler left pending.
    ///
    /// Runs in the context of the script that created the server, like every other `http.Server`
    /// connection event. It doesn't use the handlers' own context, because each server has one
    /// set of handlers and they come from the first upgrade.
    #[inline(always)]
    fn dispatch(&self, callback: impl FnOnce() -> JsResult<()>) {
        let handler = self.0.handler();
        // `server` is only cleared when the server drains, and an open socket prevents that.
        let _context = handler
            .server
            .get()
            .map(|server| handler.vm().enter_context(server.context_id()));
        crate::dispatch::fold(callback());
    }
}

impl WebSocketHandler for WsPackageSocket {
    #[inline(always)]
    fn on_event(this: UserData<'_, Self>, ws: &AnyWebSocket, event: Event<'_>) {
        match event {
            Event::Open => this.0.attach(ws),
            Event::Message(message, opcode) => {
                this.dispatch(|| this.on_message(ws, message, opcode))
            }
            Event::Drain => this.dispatch(|| this.call(this.0.handler().on_drain, |_| Ok([]))),
            Event::Ping(message) => this.dispatch(|| {
                this.call(this.0.handler().on_ping, |global| {
                    Ok([ArrayBuffer::create_buffer(global, message)?])
                })
            }),
            Event::Pong(message) => this.dispatch(|| {
                this.call(this.0.handler().on_pong, |global| {
                    Ok([ArrayBuffer::create_buffer(global, message)?])
                })
            }),
            Event::Close(code, message) => this.dispatch(|| this.on_close(code, message)),
        }
    }
}

/// Calls `callback` inside `ws.cork()`, so everything it sends goes out in one write.
#[inline]
fn call_corked(
    ws: &AnyWebSocket,
    global_object: &JSGlobalObject,
    callback: JSValue,
    this_value: JSValue,
    args: &[JSValue],
) -> JsResult<JSValue> {
    ws.cork(|| callback.call(global_object, this_value, args))
}
