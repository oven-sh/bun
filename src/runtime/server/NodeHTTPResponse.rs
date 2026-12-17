use core::cell::Cell;
use core::ffi::{c_uint, c_void};
use core::ptr;
use std::borrow::Cow;

use bitflags::bitflags;
use bstr::BStr;

use bun_core::{scoped_log, strings};
use bun_http::Method as HttpMethod;
use bun_http1::request::{Field, parse_trailers};
use bun_jsc::JsCell;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, JsWrapper, StringOrJsBytes};
use bun_jsc::virtual_machine::ErrorOrigin;
use bun_ptr::{AsCtxPtr, OptionCellExt as _, RefPtr};
use bun_uws as uws;
use bun_uws_sys as uws_sys;

use crate::generated_bindgen::node_http_response::js_NodeHTTPResponse as js;
use crate::node::types::Flavor;
use crate::node::{Encoding, StringOrBuffer};
use crate::server::jsc::{
    self, ErrorCode, JSGlobalObject, JSValue, JsResult, StrongOptional, VirtualMachine,
};
use crate::server::node_http_headers::CapturedHeaders;
use crate::server::{AnyServer, AnyServerTag, HTTPStatusText, PendingRequest, Served};

bun_core::declare_scope!(NodeHTTPResponse, visible);

/// The uWS response of the socket. JSNodeHTTPServerSocket grants it to one response at a time and takes it back.
mod connection {
    use super::Flags;
    use bun_uws as uws;

    pub(super) struct Connection(uws::ResponseCell);

    const _: () = assert!(size_of::<Connection>() == size_of::<Option<uws::AnyResponse>>());

    impl Connection {
        pub(super) fn new(raw_response: uws::StoredResponse) -> Self {
            Self(uws::ResponseCell::new(raw_response))
        }

        /// To send bytes or change the state of the response in flight. Only for the current response.
        #[inline]
        pub(super) fn writer(&self, flags: Flags) -> Option<uws::AnyResponse<'_>> {
            if flags.contains(Flags::CURRENT) {
                self.0.get()
            } else {
                None
            }
        }

        /// To read the connection's state or control the reads of the request. Also for a queued response.
        #[inline]
        pub(super) fn reader(&self) -> Option<uws::AnyResponse<'_>> {
            self.0.get()
        }

        /// The socket closed, or the server socket took the connection back.
        pub(super) fn release(&self) {
            self.0.clear();
        }
    }
}

// R-2 (host-fn re-entrancy): every JS-exposed method takes `&self`; per-field
// interior mutability via `Cell` / `JsCell`.
/// `NodeHTTPResponse`, declared in `NodeHTTPResponse.bind.ts`.
#[derive(bun_ptr::RefCounted)]
pub(crate) struct NodeHTTPResponse {
    ref_count: bun_ptr::RefCount<Self>,

    connection: connection::Connection,

    pub(crate) flags: Cell<Flags>,

    pub poll_ref: jsc::Ref,

    pub(crate) body_read_state: Cell<BodyReadState>,
    pub(crate) body_read_ref: jsc::Ref,
    /// Held until `mark_request_as_done`.
    pending_ref: Cell<Option<PendingRequest<RefPtr<Self>>>>,
    /// What the handler returned, with the ref of the dispatch that waits for it.
    pub(crate) promise: Cell<Option<(StrongOptional, RefPtr<Self>)>>,
    pub(crate) server: AnyServer,

    /// node:http: the raw trailer section that followed THIS request's chunked
    /// body. Moved off the connection's single per-parse buffer the moment the
    /// body finishes (still inside the parser), because a pipelined request's
    /// parse would otherwise overwrite it before this request's JS reads it.
    pub(crate) request_trailers: Cell<Vec<u8>>,
    /// The JS wrapper. The server socket roots it for as long as `get_this_value()` returns it.
    this_value: Cell<JSValue>,
    /// node:http: this request's header section captured at dispatch as
    /// [u32 nameLen][u32 valueLen][name][value]... so req.rawHeaders /
    /// req.headers materialize lazily instead of paying 2N JSStrings + a
    /// JSArray on every request. headersObject reads it and leaves it in
    /// place; takeRawHeaders empties it.
    raw_request_headers: Cell<CapturedHeaders>,
    pub(crate) bytes_written: Cell<usize>,

    /// Number of bytes at the end of `pending_pinned_write_owner` that the socket has not accepted yet.
    pending_pinned_write_len: Cell<c_uint>,
    /// Owns the bytes of a large `res.write()` whose tail is not copied into uWS: either a
    /// `Utf8WithString` (holds the WTFStringImpl ref) or a `Buffer`
    /// view. The cached `pendingWriteBuffer` slot GC-roots the JS cell; for
    /// buffers the underlying ArrayBuffer is additionally `pin()`ed.
    pending_pinned_write_owner: Cell<crate::node::StringOrBuffer<'static>>,
    /// In the place of a pin, for a view without an ArrayBuffer.
    pending_pinned_write_hold: Cell<Option<bun_jsc::HeldVector>>,

    /// Held while the deferred flush is registered.
    auto_flush_ref: Cell<Option<RefPtr<Self>>>,

    held: JsCell<Option<Box<HeldOutput>>>,
}

/// What a response was given while an earlier one had the connection. `start()` makes the uWS calls with it that the response would have made.
#[derive(Default)]
struct HeldOutput {
    parts: Vec<Held>,
    len: usize,
}

enum Held {
    Informational(Box<[u8]>),
    Head { bytes: Vec<u8>, state: u32 },
    FlushHeaders,
    Trailers(Box<[u8]>),
    Write(StringOrBuffer<'static>),
    End(StringOrBuffer<'static>),
}

impl Held {
    fn len(&self) -> usize {
        match self {
            Held::Informational(bytes) | Held::Trailers(bytes) => bytes.len(),
            Held::Head { bytes, .. } => bytes.len(),
            Held::FlushHeaders => 0,
            Held::Write(bytes) | Held::End(bytes) => bytes.slice().len(),
        }
    }
}

bitflags! {
    #[repr(transparent)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct Flags: u16 {
        const SOCKET_CLOSED                       = 1 << 0;
        const REQUEST_HAS_COMPLETED               = 1 << 1;
        const ENDED                               = 1 << 2;
        /// The call that emits 'request' hasn't returned, so no tick has run since the response was made.
        const IN_LISTENER                         = 1 << 3;
        /// The server socket granted the connection to this response. A queued pipelined response waits for it.
        const CURRENT                             = 1 << 4;
        /// Not stored: `get_flags()` reports `pending_ref` with it.
        const IS_REQUEST_PENDING                  = 1 << 5;
        /// A queued pipelined response that has not had the connection yet.
        const HOLDS                               = 1 << 6;
        /// See `update_parked`.
        const PARKED                              = 1 << 7;
        /// The dispatch of a queued response threw. It's sent if it has ended by its turn.
        const DISPATCH_THREW                      = 1 << 8;
        const WROTE_WITH_CALLBACK                 = 1 << 9;
        /// Only as `node`, and only while Node would still have all of the output in the response's chunk buffer.
        const CAN_FAIL_WRITES                     = 1 << 10;
        /// `abort()` discarded writes whose callbacks are still to come.
        const WRITES_FAILED                       = 1 << 11;
    }
}

const _: () = assert!(size_of::<Flags>() == 2);

impl Flags {
    /// Did the user end the request?
    #[inline]
    pub(crate) fn is_requested_completed_or_ended(self) -> bool {
        self.intersects(Flags::REQUEST_HAS_COMPLETED | Flags::ENDED)
    }

    #[inline]
    pub(crate) fn is_done(self) -> bool {
        self.is_requested_completed_or_ended() || self.contains(Flags::SOCKET_CLOSED)
    }
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum BodyReadState {
    #[default]
    None = 0,
    /// uws still owes this request body chunks.
    Pending = 1,
    /// The last chunk arrived. Only this means the body is whole.
    Complete = 2,
    /// The connection closed before the last chunk.
    Aborted = 3,
    /// The reader let go of the body before the last chunk.
    Detached = 5,
}

unsafe extern "C" {
    // `socket` is the opaque uSockets handle from `AnyResponse::socket()`. Module-private: every caller passes a live one.
    safe fn Bun__NodeHTTP__setResponseTrailers(
        is_ssl: bool,
        socket: *mut c_void,
        trailers: *const u8,
        length: usize,
    );
    // False unless `response` has waited longest for the connection.
    safe fn Bun__NodeHTTP__startResponse(
        is_ssl: bool,
        socket: *mut c_void,
        response: JSValue,
    ) -> bool;
    safe fn Bun__NodeHTTP__onRequestParked(ssl: core::ffi::c_int, socket: *mut c_void);
    // False when no read of this socket is being parsed.
    safe fn Bun__NodeHTTP__notifyWhenReadParsed(ssl: core::ffi::c_int, socket: *mut c_void)
    -> bool;

    // `&JSGlobalObject` encodes non-null/aligned; `status_message` is the
    // ptr/len of a Rust `&[u8]` and `response` is a live `uws::Response<SSL>*`
    // from the matched `AnyResponse` arm. Module-private with one call site.
    safe fn NodeHTTPServer__writeHead_http(
        global_object: &JSGlobalObject,
        status_message: *const u8,
        status_message_length: usize,
        headers_object_value: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
        response: *mut c_void,
    );

    safe fn NodeHTTPServer__renderHead(
        global_object: &JSGlobalObject,
        status: *const u8,
        status_len: usize,
        headers: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
        bytes: *mut c_void,
        reserve: extern "C" fn(bytes: *mut c_void, len: usize) -> *mut u8,
    ) -> u32;
    safe fn NodeHTTPServer__sendHead(
        is_ssl: bool,
        response: *mut c_void,
        head: *const u8,
        length: usize,
        state: u32,
    );

    safe fn NodeHTTPServer__bytesOfChunk(
        chunk: JsLocal<'_>,
        bytes: &mut *const u8,
        length: &mut usize,
    ) -> bool;
    safe fn NodeHTTPServer__writeWholeResponse(
        is_ssl: bool,
        response: *mut c_void,
        status: *const u8,
        status_len: usize,
        headers: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
        body: *const u8,
        body_len: usize,
    ) -> bool;
    safe fn NodeHTTPServer__writeFirstChunk(
        is_ssl: bool,
        response: *mut c_void,
        status: *const u8,
        status_len: usize,
        headers: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
        body: *const u8,
        body_len: usize,
    ) -> bool;
    safe fn NodeHTTPServer__finishWholeResponse(
        is_ssl: bool,
        response: *mut c_void,
        body_len: usize,
    ) -> bool;
    safe fn NodeHTTPServer__writeHead_https(
        global_object: &JSGlobalObject,
        status_message: *const u8,
        status_message_length: usize,
        headers_object_value: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
        response: *mut c_void,
    );
}

/// `globalObject.ERR(.CODE, msg, .{}).throw()` — the actual error-construction
/// body, kept non-generic and out of line.
///
/// Every caller is an error branch that is essentially never taken on the
/// node:http response hot path (`write_head` / `write_or_end` / `cork`). Marking
/// this `#[cold]` + `#[inline(never)]` keeps the `ErrorBuilder::throw` codegen —
/// message formatting (`core::fmt`), error-code table lookup, JS error object
/// allocation — physically separated from those hot functions so it neither
/// bloats them nor pollutes their icache footprint. Being non-generic also means
/// it's emitted once instead of once per `T`.
#[cold]
#[inline(never)]
fn err_throw_cold(global: &JSGlobalObject, code: ErrorCode, msg: &'static str) -> jsc::JsError {
    global.err(code, format_args!("{}", msg)).throw()
}

/// Thin generic wrapper so call sites can `return err_throw(...)` from any
/// `JsResult<T>`-returning fn; all the weight lives in [`err_throw_cold`].
#[inline]
fn err_throw<T>(global: &JSGlobalObject, code: ErrorCode, msg: &'static str) -> JsResult<T> {
    Err(err_throw_cold(global, code, msg))
}

/// Same text as the `ERR_HTTP_CONTENT_LENGTH_MISMATCH` row of `simpleErrorMessages` in ErrorCode.cpp.
#[cold]
#[inline(never)]
fn err_throw_content_length_mismatch(
    global: &JSGlobalObject,
    actual: usize,
    expected: u64,
) -> jsc::JsError {
    global
        .err(
            ErrorCode::ERR_HTTP_CONTENT_LENGTH_MISMATCH,
            format_args!(
                "Response body's content-length of {actual} byte(s) does not match the content-length of {expected} byte(s) set in header"
            ),
        )
        .throw()
}

/// AnyResponse `is_ssl()` shim (upstream lacks this accessor).
#[inline]
fn any_response_is_ssl(r: &uws::AnyResponse) -> bool {
    matches!(r, uws::AnyResponse::SSL(_))
}

// uSockets callback adapters: AnyResponse::on_data/on_timeout/on_writable expect
// `Fn(*mut U, ...)` (capture-less); adapt to `&self` method bodies.
fn on_timeout_shim(this: *mut NodeHTTPResponse, resp: uws::AnyResponse) {
    // SAFETY: registered with `self`'s address; live while callback is armed.
    // R-2: deref as shared (`&*const`) — bodies take `&self`.
    unsafe { (*this.cast_const()).on_timeout(resp) }
}
fn on_data_shim(this: *mut NodeHTTPResponse, _: uws::AnyResponse, chunk: &[u8], last: bool) {
    // SAFETY: see on_timeout_shim.
    unsafe { (*this.cast_const()).on_data(chunk, last) }
}
fn on_drain_shim(this: *mut NodeHTTPResponse, off: u64, resp: uws::AnyResponse) -> bool {
    // SAFETY: see on_timeout_shim.
    unsafe { (*this.cast_const()).on_drain(off, resp) }
}

extern "C" fn on_auto_flush_trampoline(ctx: *mut c_void) -> bool {
    // SAFETY: `ctx` is the `*const NodeHTTPResponse` registered by
    // `register_auto_flush`; `DeferredTaskQueue::run` feeds it back unchanged
    // on the JS thread. `on_auto_flush` takes `&self`.
    unsafe { (*(ctx.cast_const().cast::<NodeHTTPResponse>())).on_auto_flush() }
}

/// Unpack the `AnyServer` tagged-pointer u64 handed across FFI from C++.
///
/// The packed repr is bits 0..49 = ptr,
/// bits 49..64 = tag, with tag = `1024 - index` (see `bun_ptr::tagged_pointer`).
/// The Rust `AnyServer` stores `(tag, ptr)` unpacked, so map the wire tag back
/// to `AnyServerTag` here.
#[inline]
fn any_server_from_packed(packed: u64) -> AnyServer {
    let repr = bun_ptr::TaggedPtr::from(packed);
    let tag = match repr.data() {
        1024 => AnyServerTag::HTTPServer,
        1023 => AnyServerTag::HTTPSServer,
        _ => unreachable!("Invalid pointer tag"),
    };
    AnyServer {
        tag,
        ptr: repr.get::<()>(),
    }
}

/// Writes larger than this take the pinned zero-copy path; below it the cork
/// buffer (`LoopData::CORK_COPY_MAX` = 16KB) already handles the copy.
const PINNED_WRITE_THRESHOLD: usize = 16 * 1024;

impl NodeHTTPResponse {
    // ─── R-2 interior-mutability helpers ─────────────────────────────────────

    /// Read-modify-write the packed `Cell<Flags>` through `&self`.
    #[inline]
    fn update_flags(&self, f: impl FnOnce(&mut Flags)) {
        let mut v = self.flags.get();
        f(&mut v);
        self.flags.set(v);
    }

    // ─────────────────────────────────────────────────────────────────────────

    #[inline]
    pub(crate) fn writer(&self) -> Option<uws::AnyResponse<'_>> {
        self.connection.writer(self.flags.get())
    }

    #[inline]
    pub(crate) fn reader(&self) -> Option<uws::AnyResponse<'_>> {
        self.connection.reader()
    }

    pub(crate) fn get_this_value(&self) -> JSValue {
        if self.reader().is_none() || self.flags.get().contains(Flags::SOCKET_CLOSED) {
            return JSValue::ZERO;
        }
        self.this_value.get()
    }

    /// Whether what this response is given has to wait for `start()`.
    #[inline]
    fn holds(&self) -> bool {
        let over = Flags::SOCKET_CLOSED | Flags::REQUEST_HAS_COMPLETED;
        self.flags.get().intersection(Flags::HOLDS | over) == Flags::HOLDS
    }

    #[cold]
    fn hold(&self, part: Held) {
        self.held.with_mut(|held| {
            let held = held.get_or_insert_default();
            held.len += part.len();
            held.parts.push(part);
        });
    }

    /// Called at this request's body fin, still inside the parser: move the
    /// connection's captured trailer section onto this request before the next
    /// pipelined message's parse can overwrite it. A no-op unless a chunked
    /// body's trailer section was captured for this exact message.
    fn capture_request_trailers(&self) {
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }
        let Some(raw) = self.reader() else {
            return;
        };
        let trailers = raw.take_request_trailers();
        if !trailers.is_empty() {
            self.request_trailers.set(trailers);
        }
    }

    pub(crate) fn pause_socket(&self) {
        scoped_log!(NodeHTTPResponse, "pauseSocket");
        let flags = self.flags.get();
        let Some(raw) = self.reader() else {
            return;
        };
        if flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }
        raw.pause();
        self.update_parked();
    }

    fn resume_socket(&self) {
        scoped_log!(NodeHTTPResponse, "resumeSocket");
        let flags = self.flags.get();
        if let Some(raw) = self.reader()
            && !flags.contains(Flags::SOCKET_CLOSED)
        {
            raw.resume();
        }
        self.update_parked();
    }

    pub(crate) fn maybe_stop_reading_body(&self, this_value: JSValue) {
        let flags = self.flags.get();
        // An ended response keeps a body that a reader is armed for: it completes at its last chunk.
        let stopped = if flags.contains(Flags::SOCKET_CLOSED) {
            Some(BodyReadState::Aborted)
        } else if flags.contains(Flags::ENDED)
            && !js::on_data_get_cached(this_value).is_some_and(|cb| cb.is_cell())
        {
            Some(BodyReadState::Detached)
        } else {
            None
        };
        if let Some(to) = stopped {
            if self.leave_pending(to) {
                self.mark_request_as_done_if_necessary();
            }
        }
    }

    /// The only way out of `Pending` besides the last chunk. Returns whether it left `Pending`.
    fn leave_pending(&self, to: BodyReadState) -> bool {
        if self.body_read_state.get() != BodyReadState::Pending {
            return false;
        }
        if !self.flags.get().contains(Flags::SOCKET_CLOSED) {
            self.release_body_slot();
        }
        self.body_read_state.set(to);
        self.update_parked();
        if self.body_read_ref.has.get() {
            self.body_read_ref.unref(VirtualMachine::get());
        }
        true
    }

    /// Parks a request whose response is sent and whose body reads are paused. Like libuv after `uv_read_stop()`, it stops holding the event loop: https://github.com/libuv/libuv/blob/v1.51.0/src/unix/stream.c#L1465-L1477
    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_updateParked", no_catch)]
    pub(crate) fn update_parked(&self) {
        let flags = self.flags.get();
        let pending = self.body_still_arriving();
        let parked = pending
            && flags.contains(Flags::REQUEST_HAS_COMPLETED)
            && self
                .reader()
                .is_some_and(|raw| raw.is_paused() && raw.has_fully_drained());
        if parked == flags.contains(Flags::PARKED) {
            return;
        }
        self.update_flags(|f| f.toggle(Flags::PARKED));
        self.server.note_request_parked(parked);
        if parked {
            self.body_read_ref.unref(VirtualMachine::get());
            if let Some(raw) = self.reader() {
                Bun__NodeHTTP__onRequestParked(
                    any_response_is_ssl(&raw) as core::ffi::c_int,
                    raw.socket().cast(),
                );
            }
        } else if pending {
            self.body_read_ref.r#ref(VirtualMachine::get());
        }
    }

    fn mark_socket_closed(&self) {
        self.update_flags(|f| f.insert(Flags::SOCKET_CLOSED));
        self.leave_pending(BodyReadState::Aborted);
    }

    /// The call that emits 'request' threw. The connection closes behind this response.
    #[cold]
    pub(crate) fn on_dispatch_threw(&self) {
        let flags = self.flags.get();
        if !flags.contains(Flags::CURRENT) {
            return self.update_flags(|f| f.insert(Flags::DISPATCH_THREW));
        }
        // An ended response that still drains completes from `on_drain()` or `on_abort()`.
        if flags.contains(Flags::ENDED) {
            return;
        }
        if !self.is_socket_closed_or_closing()
            && !flags.contains(Flags::REQUEST_HAS_COMPLETED)
            && let Some(raw_response) = self.writer()
            && raw_response.state().is_response_pending()
        {
            if raw_response.state().is_http_status_called() {
                raw_response.end_without_body(true);
            } else if raw_response.has_fully_drained() {
                raw_response.end_stream(true);
            } else {
                raw_response.abandon();
            }
        }
        self.update_flags(|f| f.insert(Flags::ENDED));
        self.on_request_complete();
    }

    /// uws's per-connection body handler slot is still this request's.
    fn body_still_arriving(&self) -> bool {
        self.body_read_state.get() == BodyReadState::Pending
    }

    /// Null uws's data handler slot if it is still this request's.
    fn release_body_slot(&self) {
        if self.body_still_arriving() {
            scoped_log!(NodeHTTPResponse, "clearOnData");
            if let Some(raw_response) = self.reader() {
                raw_response.clear_on_data();
            }
        }
    }

    fn should_request_be_pending(&self) -> bool {
        let flags = self.flags.get();
        // No further uws callback comes for `pending_ref`, so `mark_request_as_done()` has to release it.
        if flags.contains(Flags::SOCKET_CLOSED) {
            return false;
        }

        // The body keeps the request pending only while uws still owes it chunks.
        let body_pending = self.body_still_arriving();

        if flags.contains(Flags::ENDED) {
            // Pending until the request body is read and the response body has drained.
            return body_pending || !flags.contains(Flags::REQUEST_HAS_COMPLETED);
        }

        true
    }

    fn mark_request_as_done(&self) {
        scoped_log!(NodeHTTPResponse, "markRequestAsDone()");
        let _pending_ref = self.pending_ref.take();
        // After an abort the promise may never settle.
        let _dispatch_ref = self.take_dispatch_ref();

        let vm = VirtualMachine::get();
        self.clear_on_data_callback(self.get_this_value(), vm.global());
        debug_assert!(!self.flags.get().contains(Flags::PARKED));
        self.clear_pending_pinned_write(vm.global(), JSValue::ZERO);
        drop(self.held.replace(None));

        self.poll_ref.unref(vm);
        self.unregister_auto_flush();
    }

    /// Unroots `promise`.
    fn take_dispatch_ref(&self) -> Option<RefPtr<Self>> {
        self.promise.take().map(|(_, dispatch_ref)| dispatch_ref)
    }

    pub(crate) fn is_request_pending(&self) -> bool {
        self.pending_ref.is_some()
    }

    pub(crate) fn mark_request_as_done_if_necessary(&self) {
        if self.is_request_pending() && !self.should_request_be_pending() {
            self.mark_request_as_done();
        }
    }

    fn is_done(&self) -> bool {
        self.flags.get().is_done()
    }

    fn is_requested_completed_or_ended(&self) -> bool {
        self.flags.get().is_requested_completed_or_ended()
    }

    pub(crate) fn set_on_aborted_handler(&self) {
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }
        if let Some(raw_response) = self.reader() {
            raw_response.on_timeout(on_timeout_shim, self.as_ctx_ptr());
        }
    }

    pub(crate) fn get_finished(&self) -> bool {
        self.flags.get().contains(Flags::REQUEST_HAS_COMPLETED)
    }

    /// Closed, or closing once uws finishes the read it is parsing (HTTP_NODE_CLOSE_AFTER_MESSAGE).
    pub(crate) fn is_socket_closed_or_closing(&self) -> bool {
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return true;
        }
        // The connection outlives the socket of a done request: do not read it.
        if flags.is_done() {
            return false;
        }
        self.reader()
            .is_some_and(|raw| raw.state().is_node_close_after_message())
    }

    pub(crate) fn get_flags(&self) -> i32 {
        let mut flags = self.flags.get();
        if self.is_socket_closed_or_closing() {
            flags.insert(Flags::SOCKET_CLOSED);
        }
        flags.set(Flags::IS_REQUEST_PENDING, self.is_request_pending());
        flags.bits() as i32
    }

    pub(crate) fn get_has_body(&self) -> i32 {
        let mut result: i32 = 0;
        match self.body_read_state.get() {
            BodyReadState::None => {}
            BodyReadState::Pending => result |= 1 << 1,
            BodyReadState::Complete | BodyReadState::Detached => result |= 1 << 2,
            BodyReadState::Aborted => result |= 1 << 3,
        }

        result
    }

    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_bufferedAmount", no_catch)]
    pub(crate) fn get_buffered_amount(&self) -> u64 {
        let flags = self.flags.get();
        if flags.contains(Flags::REQUEST_HAS_COMPLETED) || flags.contains(Flags::SOCKET_CLOSED) {
            return 0;
        }
        if flags.contains(Flags::HOLDS) {
            return self.held.get().as_ref().map_or(0, |held| held.len as u64);
        }
        if let Some(raw_response) = self.reader() {
            return raw_response
                .get_buffered_amount()
                .saturating_add(self.pending_pinned_write_len.get().into());
        }
        0
    }
}

fn handle_ended_if_necessary(state: uws::State, global_object: &JSGlobalObject) -> JsResult<()> {
    if !state.is_response_pending() {
        return err_throw(
            global_object,
            ErrorCode::ERR_HTTP_HEADERS_SENT,
            "Stream is already ended",
        );
    }
    Ok(())
}

impl NodeHTTPResponse {
    /// `writeHead` (also the write-head phase of
    /// `writeHeadAndEnd`): args are (statusCode, statusMessage, headersArray),
    /// plus the auto-header bits + keep-alive timeout the C++ side renders
    /// natively (kAutoHeader* in NodeHTTP.cpp).
    pub(crate) fn write_head(
        &self,
        cx: &mut JsScope<'_>,
        status_code: u16,
        status_message: Option<bun_core::String>,
        headers: JsLocal<'_>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> JsResult<()> {
        let global_object = cx.global();
        let headers_object_value: JSValue = if headers.to_js() != JSValue::NULL {
            headers.to_js()
        } else {
            JSValue::UNDEFINED
        };
        // The status line is Latin-1, like Node's.
        let status_message = status_message.unwrap_or_default();
        let status_message = latin1_of(&status_message);
        let status_message_bytes: &[u8] = &status_message;

        if self.is_requested_completed_or_ended() {
            return err_throw(
                global_object,
                ErrorCode::ERR_STREAM_ALREADY_FINISHED,
                "Stream is already ended",
            );
        }

        if self.is_socket_closed_or_closing() {
            // We haven't emitted the "close" event yet.
            return Ok(());
        }
        let has_head = if let Some(raw_response) = self.writer() {
            let state = raw_response.state();
            handle_ended_if_necessary(state, global_object)?;
            state.is_http_status_called()
        } else {
            self.held.get().as_ref().is_some_and(|held| {
                held.parts
                    .iter()
                    .any(|part| matches!(part, Held::Head { .. }))
            })
        };
        if has_head {
            return err_throw(
                global_object,
                ErrorCode::ERR_HTTP_HEADERS_SENT,
                "Stream already started",
            );
        }

        // ServerResponse checks earlier, and user code can run in between. Node's checkInvalidHeaderChar.
        if status_message_bytes
            .iter()
            .any(|&c| c != b'\t' && (c < 0x20 || c == 0x7f))
        {
            return err_throw(
                global_object,
                ErrorCode::ERR_INVALID_CHAR,
                "Invalid character in statusMessage",
            );
        }

        'do_it: {
            if status_message_bytes.is_empty() {
                if let Some(status_message) = HTTPStatusText::get(status_code) {
                    self.send_head(
                        global_object,
                        status_message,
                        headers_object_value,
                        auto_header_bits,
                        keep_alive_timeout_secs,
                    )?;
                    break 'do_it;
                }
            }

            let message: &[u8] = if !status_message_bytes.is_empty() {
                status_message_bytes
            } else {
                b"HM"
            };

            // 256-byte stack buffer + plain memcpy. The previous Vec + write! +
            // BStr-Display path showed up at 0.54% incl in perf (core::fmt vtable
            // + BStr UTF-8 chunk-validation).
            let mut itoa_buf = bun_core::fmt::ItoaBuf::new();
            let code = bun_core::fmt::itoa(&mut itoa_buf, status_code);
            let n = code.len() + 1 + message.len();

            let mut stack_buf = [0u8; 256];
            if n <= stack_buf.len() {
                stack_buf[..code.len()].copy_from_slice(code);
                stack_buf[code.len()] = b' ';
                stack_buf[code.len() + 1..n].copy_from_slice(message);
                self.send_head(
                    global_object,
                    &stack_buf[..n],
                    headers_object_value,
                    auto_header_bits,
                    keep_alive_timeout_secs,
                )?;
            } else {
                // Heap fallback for absurdly long status messages (> 252 bytes).
                let mut heap = Vec::with_capacity(n);
                heap.extend_from_slice(code);
                heap.push(b' ');
                heap.extend_from_slice(message);
                self.send_head(
                    global_object,
                    &heap,
                    headers_object_value,
                    auto_header_bits,
                    keep_alive_timeout_secs,
                )?;
            }
        }

        Ok(())
    }

    /// `handle.writeHeadAndEnd(status, statusMessage, headersArray, chunk,
    /// encoding, strictContentLength)` — the writeHead + end pair under one
    /// native cork and one JS->native crossing, replacing
    /// `handle.cork(() => { handle.writeHead(...); handle.end(...) })` (three
    /// crossings and a per-request closure) on the node:http response path.
    pub(crate) fn write_head_and_end(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        status_code: u16,
        status_message: Option<bun_core::String>,
        headers: JsLocal<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
        strict_content_length: Option<f64>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> JsResult<JSValue> {
        self.write_head_and::<true>(
            this_value.to_js(),
            cx,
            status_code,
            status_message,
            headers,
            chunk,
            encoding,
            JSValue::UNDEFINED,
            strict_content_length,
            auto_header_bits,
            keep_alive_timeout_secs,
        )
    }

    /// The first `res.write()`: the head and the chunk in one call, so every argument is converted before a byte is sent.
    pub(crate) fn write_head_and_write(
        &self,
        cx: &mut JsScope<'_>,
        status_code: u16,
        status_message: Option<bun_core::String>,
        headers: JsLocal<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
        callback: Option<JsLocal<'_, Callable>>,
        strict_content_length: Option<f64>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> JsResult<JSValue> {
        self.write_head_and::<false>(
            JSValue::ZERO,
            cx,
            status_code,
            status_message,
            headers,
            chunk,
            encoding,
            callback.map_or(JSValue::UNDEFINED, JsLocal::to_js),
            strict_content_length,
            auto_header_bits,
            keep_alive_timeout_secs,
        )
    }

    fn write_head_and<const IS_END: bool>(
        &self,
        this_value: JSValue,
        cx: &mut JsScope<'_>,
        status_code: u16,
        status_message: Option<bun_core::String>,
        headers: JsLocal<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
        callback: JSValue,
        strict_content_length: Option<f64>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> JsResult<JSValue> {
        let flags = self.flags.get();
        if flags.contains(Flags::REQUEST_HAS_COMPLETED) || flags.contains(Flags::SOCKET_CLOSED) {
            return err_throw(
                cx.global(),
                ErrorCode::ERR_STREAM_ALREADY_FINISHED,
                "Stream is already ended",
            );
        }

        // Whatever throws, throws before the first byte of the head.
        let chunk = Chunk::from_js(cx.global(), chunk, encoding.to_js())?;
        self.check_content_length::<IS_END>(cx.global(), chunk.len(), strict_content_length)?;

        if IS_END
            && encoding.to_js().is_undefined_or_null()
            && status_message
                .as_ref()
                .is_none_or(|message| message.is_8bit())
            && let Some(written) = self.write_whole_response(
                this_value,
                cx.global(),
                status_code,
                status_message.as_ref().map(|message| message.latin1()),
                headers.to_js(),
                chunk.bytes.slice(),
                None,
                auto_header_bits,
                keep_alive_timeout_secs,
            )
        {
            return Ok(written);
        }

        let raw_response = self.writer();
        let mut result: JsResult<JSValue> = Ok(JSValue::UNDEFINED);
        {
            let run = || -> JsResult<JSValue> {
                self.write_head(
                    cx,
                    status_code,
                    status_message,
                    headers,
                    auto_header_bits,
                    keep_alive_timeout_secs,
                )?;
                self.send::<IS_END>(cx.global(), chunk, callback, None)
            };
            if let Some(raw_response) = raw_response {
                raw_response.corked(|| result = run());
            } else {
                result = run();
            }
        }

        result
    }

    pub(crate) fn write_whole_response_as_given(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        arguments: &[JsLocal<'_>],
    ) -> JsResult<JSValue> {
        let Some(usual) = self.usual_arguments(arguments) else {
            return Ok(JSValue::UNDEFINED);
        };
        Ok(self
            .write_whole_response(
                this_value.to_js(),
                cx.global(),
                usual.status_code,
                usual.status_message,
                usual.headers,
                usual.body,
                usual.strict_content_length,
                usual.auto_header_bits,
                usual.keep_alive_timeout_secs,
            )
            .unwrap_or(JSValue::UNDEFINED))
    }

    pub(crate) fn write_first_chunk_as_given(
        &self,
        _: &mut JsScope<'_>,
        arguments: &[JsLocal<'_>],
    ) -> JsResult<JSValue> {
        let Some(usual) = self.usual_arguments(arguments) else {
            return Ok(JSValue::UNDEFINED);
        };
        // Node sends the head for an empty chunk too.
        if usual.body.is_empty()
            || self
                .write_head_and_body::<false>(
                    usual.status_code,
                    usual.status_message,
                    usual.headers,
                    usual.body,
                    usual.strict_content_length,
                    usual.auto_header_bits,
                    usual.keep_alive_timeout_secs,
                )
                .is_none()
        {
            return Ok(JSValue::UNDEFINED);
        }
        Ok(JSValue::js_number_from_uint64(usual.body.len() as u64))
    }

    /// The arguments of `writeHeadAndEnd` and `writeHeadAndWrite`, if nothing has to be converted.
    #[inline(always)]
    fn usual_arguments<'a>(&self, arguments: &[JsLocal<'a>]) -> Option<UsualArguments<'a>> {
        let &[
            status_code,
            status_message,
            headers,
            chunk,
            encoding,
            strict_content_length,
            auto_header_bits,
            keep_alive_timeout_secs,
        ] = arguments
        else {
            return None;
        };
        let (status_code, auto_header_bits, keep_alive_timeout_secs) = (
            status_code.as_int32()?,
            auto_header_bits.as_int32()?,
            keep_alive_timeout_secs.as_int32()?,
        );
        if !(100..=999).contains(&status_code)
            || auto_header_bits < 0
            || keep_alive_timeout_secs < 0
        {
            return None;
        }
        let status_message = if status_message.to_js().is_undefined_or_null() {
            None
        } else if !status_message.to_js().is_string() {
            return None;
        } else {
            Some(bytes_of_short_chunk(status_message)?)
        };
        let body: &[u8] = if chunk.to_js().is_undefined_or_null() {
            &[]
        } else {
            bytes_of_short_chunk(chunk)?
        };
        let strict_content_length = strict_content_length_as_given(strict_content_length)?;
        let flags = self.flags.get();
        if flags.contains(Flags::REQUEST_HAS_COMPLETED)
            || flags.contains(Flags::SOCKET_CLOSED)
            || !encoding.to_js().is_undefined_or_null()
        {
            return None;
        }
        Some(UsualArguments {
            status_code: status_code as u16,
            status_message,
            headers: headers.to_js(),
            body,
            strict_content_length,
            auto_header_bits: auto_header_bits as u32,
            keep_alive_timeout_secs: keep_alive_timeout_secs as u32,
        })
    }

    pub(crate) fn end_written_body(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        strict_content_length: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let result = strict_content_length_as_given(strict_content_length)
            .and_then(|length| self.try_end_written_body(this_value.to_js(), cx.global(), length));
        Ok(result.unwrap_or(JSValue::UNDEFINED))
    }

    /// `None`: nothing was done.
    fn try_end_written_body(
        &self,
        this_value: JSValue,
        global_object: &JSGlobalObject,
        strict_content_length: Option<f64>,
    ) -> Option<JSValue> {
        let raw_response = self.writer()?;
        if self.flags.get().is_requested_completed_or_ended()
            || self.is_socket_closed_or_closing()
            || self.pending_pinned_write_len.get() > 0
        {
            return None;
        }
        let state = raw_response.state();
        if !state.is_response_pending()
            || !state.is_http_write_called()
            || !state.is_body_counted_by_length()
            || state.is_http_connection_close()
            || raw_response.get_buffered_amount() != 0
        {
            return None;
        }
        let (is_ssl, response) = http1_response(raw_response)?;
        if strict_content_length
            .is_some_and(|length| self.bytes_written.get() as u64 != (length as i64).max(0) as u64)
        {
            return None;
        }
        Some(self.finish_in_cork_buffer(this_value, global_object, is_ssl, response, 0))
    }
}

struct UsualArguments<'a> {
    status_code: u16,
    status_message: Option<&'a [u8]>,
    headers: JSValue,
    body: &'a [u8],
    strict_content_length: Option<f64>,
    auto_header_bits: u32,
    keep_alive_timeout_secs: u32,
}

/// `None`: it would have to be converted.
#[inline(always)]
fn strict_content_length_as_given(length: JsLocal<'_>) -> Option<Option<f64>> {
    let length = length.to_js();
    if length.is_undefined() {
        Some(None)
    } else {
        length.get_number().map(Some)
    }
}

/// Whether it is TLS, and the `uWS::HttpResponse`.
#[inline(always)]
fn http1_response(response: uws::AnyResponse) -> Option<(bool, *mut c_void)> {
    match response {
        uws::AnyResponse::TCP(_) => Some((false, response.as_ptr())),
        uws::AnyResponse::SSL(_) => Some((true, response.as_ptr())),
        uws::AnyResponse::H3(_) | uws::AnyResponse::H2(_) => None,
    }
}

fn bytes_of_short_chunk(chunk: JsLocal<'_>) -> Option<&[u8]> {
    if !chunk.to_js().is_cell() {
        return None;
    }
    let mut bytes: *const u8 = ptr::null();
    let mut length: usize = 0;
    if !NodeHTTPServer__bytesOfChunk(chunk, &mut bytes, &mut length)
        || length > PINNED_WRITE_THRESHOLD
    {
        return None;
    }
    // SAFETY: the characters of a resolved string or the bytes of a Uint8Array that the caller's frame keeps alive; no JavaScript runs while they are read.
    Some(unsafe { core::slice::from_raw_parts(bytes, length) })
}

impl NodeHTTPResponse {
    /// The head and the body as one write into the cork buffer. `None`: nothing was written, and the two phases do it.
    fn write_whole_response(
        &self,
        this_value: JSValue,
        global_object: &JSGlobalObject,
        status_code: u16,
        status_message: Option<&[u8]>,
        headers: JSValue,
        bytes: &[u8],
        strict_content_length: Option<f64>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> Option<JSValue> {
        let (is_ssl, response) = self.write_head_and_body::<true>(
            status_code,
            status_message,
            headers,
            bytes,
            strict_content_length,
            auto_header_bits,
            keep_alive_timeout_secs,
        )?;
        Some(self.finish_in_cork_buffer(this_value, global_object, is_ssl, response, bytes.len()))
    }

    /// Writes the head and the body, or its first chunk. Returns what `http1_response` does.
    #[inline(always)]
    fn write_head_and_body<const IS_WHOLE: bool>(
        &self,
        status_code: u16,
        status_message: Option<&[u8]>,
        headers: JSValue,
        bytes: &[u8],
        strict_content_length: Option<f64>,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> Option<(bool, *mut c_void)> {
        let mut written_status = [0u8; 128];
        let status: &[u8] = match status_message {
            None => HTTPStatusText::get(status_code)?,
            Some(message) => {
                let mut itoa_buf = bun_core::fmt::ItoaBuf::new();
                let code = bun_core::fmt::itoa(&mut itoa_buf, status_code);
                let start = code.len() + 1;
                if message.is_empty()
                    || message.len() > written_status.len() - start
                    || !message.iter().all(|c| (0x20..=0x7e).contains(c))
                {
                    return None;
                }
                written_status[..code.len()].copy_from_slice(code);
                written_status[code.len()] = b' ';
                written_status[start..start + message.len()].copy_from_slice(message);
                &written_status[..start + message.len()]
            }
        };

        let flags = self.flags.get();
        let raw_response = self.writer()?;
        if flags.is_requested_completed_or_ended()
            || self.is_socket_closed_or_closing()
            || self.pending_pinned_write_len.get() > 0
        {
            return None;
        }
        let state = raw_response.state();
        if !state.is_response_pending() || state.is_http_status_called() {
            return None;
        }
        let (is_ssl, response) = http1_response(raw_response)?;

        let bytes_written = self.bytes_written.get().saturating_add(bytes.len());
        let is_mismatch = |length: f64| {
            let length = (length as i64).max(0) as u64;
            if IS_WHOLE {
                bytes_written as u64 != length
            } else {
                bytes_written as u64 > length
            }
        };
        if strict_content_length.is_some_and(is_mismatch) {
            return None;
        }

        let write = if IS_WHOLE {
            NodeHTTPServer__writeWholeResponse
        } else {
            NodeHTTPServer__writeFirstChunk
        };
        if !write(
            is_ssl,
            response,
            status.as_ptr(),
            status.len(),
            headers,
            auto_header_bits,
            keep_alive_timeout_secs,
            bytes.as_ptr(),
            bytes.len(),
        ) {
            return None;
        }

        self.bytes_written.set(bytes_written);
        Some((is_ssl, response))
    }

    /// Ends a response of which every byte is in the cork buffer. `length` is what the last write added.
    #[inline(always)]
    fn finish_in_cork_buffer(
        &self,
        this_value: JSValue,
        global_object: &JSGlobalObject,
        is_ssl: bool,
        response: *mut c_void,
        length: usize,
    ) -> JSValue {
        self.resume_socket();
        if !this_value.is_empty() {
            js::on_aborted_set_cached(this_value, global_object, JSValue::ZERO);
        }
        self.update_flags(|f| f.insert(Flags::ENDED));
        let is_draining = NodeHTTPServer__finishWholeResponse(is_ssl, response, length);
        if is_draining && !self.flags.get().contains(Flags::SOCKET_CLOSED) {
            if let Some(raw_response) = self.writer() {
                raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
                return JSValue::js_number(-(length as f64) - 1.0);
            }
        }
        self.on_request_complete();
        JSValue::js_number_from_uint64(length as u64)
    }
}

impl NodeHTTPResponse {
    fn send_head(
        &self,
        global_object: &JSGlobalObject,
        status: &[u8],
        headers: JSValue,
        auto_header_bits: u32,
        keep_alive_timeout_secs: u32,
    ) -> JsResult<()> {
        scoped_log!(NodeHTTPResponse, "sendHead({})", BStr::new(status));
        type WriteHead =
            extern "C" fn(&JSGlobalObject, *const u8, usize, JSValue, u32, u32, *mut c_void);
        let (write_head, response): (WriteHead, *mut c_void) = match self.writer() {
            Some(r @ uws::AnyResponse::TCP(_)) => (NodeHTTPServer__writeHead_http, r.as_ptr()),
            Some(r @ uws::AnyResponse::SSL(_)) => (NodeHTTPServer__writeHead_https, r.as_ptr()),
            Some(uws::AnyResponse::H3(_) | uws::AnyResponse::H2(_)) => {
                bun_core::Output::panic(format_args!("node:http responses are always HTTP/1"));
            }
            None if self.holds() => {
                extern "C" fn reserve(bytes: *mut c_void, len: usize) -> *mut u8 {
                    // SAFETY: the `bytes` below, which nothing else uses during the call.
                    let bytes = unsafe { &mut *bytes.cast::<Vec<u8>>() };
                    bytes.resize(len, 0);
                    bytes.as_mut_ptr()
                }
                let mut bytes = Vec::<u8>::new();
                let state = bun_jsc::from_js_host_call_generic(global_object, || {
                    NodeHTTPServer__renderHead(
                        global_object,
                        status.as_ptr(),
                        status.len(),
                        headers,
                        auto_header_bits,
                        keep_alive_timeout_secs,
                        (&raw mut bytes).cast(),
                        reserve,
                    )
                })?;
                self.hold(Held::Head { bytes, state });
                return Ok(());
            }
            None => return Ok(()),
        };
        bun_jsc::from_js_host_call_generic(global_object, || {
            write_head(
                global_object,
                status.as_ptr(),
                status.len(),
                headers,
                auto_header_bits,
                keep_alive_timeout_secs,
                response,
            )
        })
    }

    pub(crate) fn write_continue(&self, cx: &mut JsScope<'_>) -> JsResult<()> {
        self.send_informational(cx.global(), b"HTTP/1.1 100 Continue\r\n\r\n")
    }

    fn send_informational(&self, global_object: &JSGlobalObject, bytes: &[u8]) -> JsResult<()> {
        if self.is_done() || self.is_socket_closed_or_closing() {
            return Ok(());
        }
        let Some(raw_response) = self.writer() else {
            if self.holds() {
                self.hold(Held::Informational(bytes.into()));
            }
            return Ok(());
        };
        handle_ended_if_necessary(raw_response.state(), global_object)?;
        raw_response.write_informational(bytes);
        // The socket is corked until the handler returns. Flush now: a 1xx is only useful ahead of the final response.
        raw_response.send_corked();
        Ok(())
    }

    /// A 1xx response that the caller rendered.
    pub(crate) fn write_informational(
        &self,
        cx: &mut JsScope<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
    ) -> JsResult<()> {
        let global_object = cx.global();
        let Some(chunk) = chunk else {
            return Ok(());
        };
        let encoding_value = encoding.to_js();
        let encoding = if encoding_value.is_string() {
            Encoding::from_js(encoding_value, global_object)?.unwrap_or(Encoding::Utf8)
        } else {
            Encoding::Utf8
        };

        let string_or_buffer =
            StringOrBuffer::from_string_or_js_bytes(global_object, chunk, encoding);
        self.send_informational(global_object, string_or_buffer.slice())
    }

    /// `trailers`: "name: value\r\n" lines. They're Latin-1, like Node's, and `addTrailers()` has refused code units above 0xFF.
    pub(crate) fn set_trailers(&self, trailers: &bun_core::String) {
        if trailers.is_empty() || self.is_done() || self.is_socket_closed_or_closing() {
            return;
        }
        let bytes = latin1_of(trailers);
        if let Some(raw_response) = self.writer() {
            set_response_trailers(raw_response, &bytes);
        } else if self.holds() {
            self.hold(Held::Trailers(bytes.into()));
        }
    }
}

fn set_response_trailers(raw_response: uws::AnyResponse, trailers: &[u8]) {
    Bun__NodeHTTP__setResponseTrailers(
        any_response_is_ssl(&raw_response),
        raw_response.socket().cast(),
        trailers.as_ptr(),
        trailers.len(),
    );
}

fn latin1_of(string: &bun_core::String) -> Cow<'_, [u8]> {
    if string.is_8bit() {
        return Cow::Borrowed(string.latin1());
    }
    string
        .utf16()
        .iter()
        .map(|&unit| u8::try_from(unit).unwrap_or(b'?'))
        .collect()
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, core::marker::ConstParamTy)]
pub(crate) enum AbortEvent {
    None = 0,
    Abort = 1,
    Timeout = 2,
    /// The socket read that `notifyWhenReadParsed` was called in is consumed.
    ReadParsed = 3,
}

impl NodeHTTPResponse {
    fn handle_abort_or_timeout<const EVENT: AbortEvent>(&self, js_value: JSValue) {
        if self.flags.get().contains(Flags::REQUEST_HAS_COMPLETED) {
            if EVENT == AbortEvent::Abort {
                // The socket is gone — no further uws callback will arrive to
                // release `pending_ref`. `on_request_complete()`
                // can set REQUEST_HAS_COMPLETED while `body_read_state` is
                // still `.pending` (a custom `ondata` reader keeps the body
                // pending across `res.end()`, see `write_or_end`), in which case
                // `mark_request_as_done()` never ran there and both that ref
                // and the server's pending-request counter are stranded. The
                // synchronous `set_closed()` from `JSNodeHTTPServerSocket::
                // onClose` has already flipped SOCKET_CLOSED, so
                // `should_request_be_pending()` is now false; let the gate
                // re-evaluate. Release the connection first so the
                // `clear_on_data_callback` reached from `mark_request_as_done`
                // can't touch the dead socket.
                self.connection.release();
                self.mark_request_as_done_if_necessary();
            }
            return;
        }

        if EVENT == AbortEvent::Abort {
            self.mark_socket_closed();
        }

        let _guard = self.ref_guard();

        let js_this: JSValue = if js_value.is_empty() {
            self.get_this_value()
        } else {
            js_value
        };
        if let Some(on_aborted) = js::on_aborted_get_cached(js_this) {
            if on_aborted.is_cell() {
                let vm = VirtualMachine::get();
                let global_this = vm.global();
                let event_loop = vm.event_loop();

                event_loop.run_callback(
                    bun_event_loop::ContextId::NONE,
                    on_aborted,
                    global_this,
                    js_this,
                    &[JSValue::js_number_from_int32(EVENT as u8 as i32)],
                );

                if EVENT == AbortEvent::Abort {
                    js::on_aborted_set_cached(js_this, global_this, JSValue::ZERO);
                }
            }
        }

        if EVENT == AbortEvent::Abort {
            // Release the pin + owner + GC root atomically before any user JS
            // (on_data_or_aborted runs the ondata callback). Clearing the slot
            // alone would un-root the pinned buffer while it is still read later.
            self.clear_pending_pinned_write(VirtualMachine::get().global(), js_this);
            let callback = js::on_data_get_cached(js_this);
            self.on_data_or_aborted(b"", true, AbortEvent::Abort, callback);
        }

        // The connection is released before the guard's release because
        // `mark_request_as_done_if_necessary()` + that release can drop the
        // last ref when the JS wrapper has already finalized; nothing between
        // them reads the connection, so releasing first avoids a post-destroy write.
        if EVENT == AbortEvent::Abort {
            if self.flags.get().contains(Flags::ENDED) {
                // An ended response that was still draining is over now: `finished` reads true, as after a drain.
                self.on_request_complete();
            } else {
                self.mark_request_as_done_if_necessary();
            }
            self.connection.release();
        }
    }

    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_onClose")]
    pub(crate) fn on_abort(&self, js_value: JSValue) {
        scoped_log!(NodeHTTPResponse, "onAbort");
        self.handle_abort_or_timeout::<{ AbortEvent::Abort }>(js_value);
    }

    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_onReadParsed", no_catch)]
    pub(crate) fn on_read_parsed(&self) {
        // Same test as notify_when_read_parsed: a TLS close that waits for spilled bytes leaves the socket open.
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }
        let callback = js::on_data_get_cached(self.get_this_value());
        self.on_data_or_aborted(&[], false, AbortEvent::ReadParsed, callback);
    }

    pub(crate) fn notify_when_read_parsed(&self) -> bool {
        let flags = self.flags.get();
        let Some(raw) = self.reader() else {
            return false;
        };
        if flags.contains(Flags::SOCKET_CLOSED) {
            return false;
        }
        Bun__NodeHTTP__notifyWhenReadParsed(
            any_response_is_ssl(&raw) as core::ffi::c_int,
            raw.socket().cast(),
        )
    }

    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_setClosed", no_catch)]
    pub(crate) fn set_closed(&self) {
        self.mark_socket_closed();
    }

    /// The turn of a queued response: takes the connection, sends what it held, and calls `onwritable` if that leaves nothing to send. Returns false if it can't be sent.
    pub(crate) fn start(&self, cx: &mut JsScope<'_>) -> JsResult<bool> {
        let flags = self.flags.get();
        if !self.holds() || (flags.contains(Flags::DISPATCH_THREW) && !flags.contains(Flags::ENDED))
        {
            return Ok(false);
        }
        let Some(raw_response) = self.reader() else {
            return Ok(false);
        };
        let js_this = self.this_value.get();
        if !Bun__NodeHTTP__startResponse(
            any_response_is_ssl(&raw_response),
            raw_response.socket().cast(),
            js_this,
        ) {
            return Ok(false);
        }
        self.update_flags(|f| {
            f.remove(Flags::HOLDS);
            f.insert(Flags::CURRENT);
        });
        let Some(held) = self.held.replace(None) else {
            return Ok(true);
        };
        let global_object = cx.global();
        let _guard = self.ref_guard();
        let on_writable = js::on_writable_get_cached(js_this).filter(|cb| cb.is_cell());
        raw_response.corked(|| {
            for part in held.parts {
                if self.flags.get().contains(Flags::SOCKET_CLOSED) {
                    break;
                }
                match part {
                    Held::Informational(bytes) => raw_response.write_informational(&bytes),
                    Held::Head { bytes, state } => NodeHTTPServer__sendHead(
                        any_response_is_ssl(&raw_response),
                        raw_response.socket().cast(),
                        bytes.as_ptr(),
                        bytes.len(),
                        state,
                    ),
                    Held::FlushHeaders => raw_response.flush_headers(false),
                    Held::Trailers(bytes) => set_response_trailers(raw_response, &bytes),
                    Held::Write(bytes) => {
                        self.spill_pending_pinned_write(global_object);
                        let chunk = Chunk {
                            bytes,
                            buffer_value: None,
                        };
                        self.send_chunk(js_this, global_object, chunk, JSValue::UNDEFINED);
                    }
                    Held::End(bytes) => {
                        self.spill_pending_pinned_write(global_object);
                        self.send_last_chunk(js_this, global_object, bytes.slice());
                    }
                }
            }
        });

        let flags = self.flags.get();
        if !flags.contains(Flags::REQUEST_HAS_COMPLETED) {
            if !flags.contains(Flags::SOCKET_CLOSED) {
                // While uWS parses this socket, the cork outlasts `corked()`.
                raw_response.send_corked();
            }
            if self.flags.get().contains(Flags::SOCKET_CLOSED) {
                return Ok(true);
            }
            if flags.contains(Flags::ENDED) || self.has_unflushed_write() {
                if let Some(on_writable) = on_writable {
                    js::on_writable_set_cached(js_this, global_object, on_writable);
                }
                raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
                return Ok(true);
            }
            raw_response.clear_on_writable();
        }
        js::on_writable_set_cached(js_this, global_object, JSValue::ZERO);
        if let Some(on_writable) = on_writable {
            on_writable.call(
                global_object,
                JSValue::UNDEFINED,
                &[JSValue::js_number_from_int32(0)],
            )?;
        }
        Ok(true)
    }

    /// `js_this` is this response's wrapper.
    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_takeBackConnection", no_catch)]
    #[inline]
    pub(crate) fn take_back_connection(&self, js_this: JSValue) {
        let flags = self.flags.get();
        if self.is_request_pending() {
            return self.take_back_unfinished_connection(js_this);
        }
        // Finished, the case of each keep-alive request: `mark_request_as_done()` left nothing of it on the connection.
        self.connection.release();
        self.flags.set(flags.difference(Flags::CURRENT));
    }

    #[cold]
    #[inline(never)]
    fn take_back_unfinished_connection(&self, js_this: JSValue) {
        scoped_log!(NodeHTTPResponse, "takeBackConnection");
        let flags = self.flags.get();
        let _guard = self.ref_guard();
        let global_object = self.server.global_this();
        if self.pending_pinned_write_len.get() > 0 {
            // The bytes that a write() already counted go out before the next response.
            if let Some(raw_response) = self.writer() {
                self.with_pinned_tail(|tail| raw_response.spill_body(tail));
            }
            self.clear_pending_pinned_write(global_object, js_this);
        }
        if let Some(raw_response) = self.reader() {
            raw_response.clear_handlers_of(self.as_ctx_ptr());
        }
        self.connection.release();
        // No close reaches it from here on, so it reads as closed now.
        self.update_flags(|f| {
            f.remove(Flags::CURRENT);
            f.insert(Flags::SOCKET_CLOSED);
        });
        self.leave_pending(BodyReadState::Aborted);
        if flags.contains(Flags::ENDED) {
            self.on_request_complete();
        } else {
            self.mark_request_as_done_if_necessary();
        }
    }

    /// A raw write or a FIN on the socket has to go out behind the zero-copy tail of an earlier `write()`.
    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_spillPendingWrite", no_catch)]
    pub(crate) fn spill_pending_write(&self) {
        self.spill_pending_pinned_write(self.server.global_this());
    }

    fn on_timeout(&self, _resp: uws::AnyResponse) {
        scoped_log!(NodeHTTPResponse, "onTimeout");
        self.handle_abort_or_timeout::<{ AbortEvent::Timeout }>(JSValue::ZERO);
    }

    pub(crate) fn pause(&self) -> bool {
        scoped_log!(NodeHTTPResponse, "doPause");
        let flags = self.flags.get();
        let ended = flags.contains(Flags::REQUEST_HAS_COMPLETED) || flags.contains(Flags::ENDED);
        if self.reader().is_none()
            || flags.contains(Flags::SOCKET_CLOSED)
            || (ended && !self.body_still_arriving())
        {
            return false;
        }
        self.pause_socket();
        true
    }

    pub(crate) fn resume(&self) -> bool {
        scoped_log!(NodeHTTPResponse, "doResume");
        // Unconditional: a paused socket defers the peer's FIN until it is resumed.
        self.resume_socket();
        let flags = self.flags.get();
        self.reader().is_some()
            && !flags.contains(Flags::REQUEST_HAS_COMPLETED)
            && !flags.contains(Flags::SOCKET_CLOSED)
            && !flags.contains(Flags::ENDED)
    }

    pub(crate) fn on_request_complete(&self) {
        if self.flags.get().contains(Flags::REQUEST_HAS_COMPLETED) {
            return;
        }
        scoped_log!(NodeHTTPResponse, "onRequestComplete");
        self.update_flags(|f| f.insert(Flags::REQUEST_HAS_COMPLETED));
        self.poll_ref.unref(VirtualMachine::get());

        self.update_parked();
        self.mark_request_as_done_if_necessary();
    }
}

pub(crate) fn on_resolve(
    cx: &mut JsScope<'_>,
    _: JsLocal<'_>,
    (this, wrapper): (&RefPtr<NodeHTTPResponse>, JsLocal<'_>),
) {
    scoped_log!(NodeHTTPResponse, "onResolve");
    let global_object = cx.global();
    let _dispatch_ref = this.take_dispatch_ref();
    this.maybe_stop_reading_body(wrapper.to_js());

    let flags = this.flags.get();
    if !flags.contains(Flags::REQUEST_HAS_COMPLETED) && !this.is_socket_closed_or_closing() {
        let this_value = this.get_this_value();
        if !this_value.is_empty() {
            js::on_aborted_set_cached(this_value, global_object, JSValue::ZERO);
        }
        // Put any held zero-copy tail on the wire before terminating so the
        // chunked stream stays well-formed.
        this.spill_pending_pinned_write(global_object);
        this.leave_pending(BodyReadState::Detached);
        if let Some(raw_response) = this.writer() {
            raw_response.clear_on_writable();
            raw_response.clear_timeout();
            if raw_response.state().is_response_pending() {
                raw_response.end_without_body(raw_response.state().is_http_connection_close());
            }
        }
        this.on_request_complete();
    }
}

pub(crate) fn on_reject(
    cx: &mut JsScope<'_>,
    err: JsLocal<'_>,
    (this, wrapper): (&RefPtr<NodeHTTPResponse>, JsLocal<'_>),
) {
    let global_object = cx.global();
    let _dispatch_ref = this.take_dispatch_ref();
    this.maybe_stop_reading_body(wrapper.to_js());

    let flags = this.flags.get();
    if !flags.contains(Flags::REQUEST_HAS_COMPLETED) && !this.is_socket_closed_or_closing() {
        let this_value = this.get_this_value();
        if !this_value.is_empty() {
            js::on_aborted_set_cached(this_value, global_object, JSValue::ZERO);
        }
        // Put any held zero-copy tail on the wire before the terminating chunk
        // so the client's chunked decoder stays in sync.
        this.spill_pending_pinned_write(global_object);
        this.leave_pending(BodyReadState::Detached);
        if let Some(raw_response) = this.writer() {
            raw_response.clear_on_writable();
            raw_response.clear_timeout();
            if !raw_response.state().is_http_status_called() {
                raw_response.write_status(b"500 Internal Server Error");
            }
            raw_response.end_stream(raw_response.state().is_http_connection_close());
        }

        this.on_request_complete();
    }

    let _ = VirtualMachine::get().uncaught_exception(
        global_object,
        err.to_js(),
        ErrorOrigin::UnhandledRejection,
    );
}

/// The chunk of a `write()` or an `end()`, once its encoding is known to be valid.
struct Chunk {
    bytes: StringOrBuffer<'static>,
    /// The JS buffer `bytes` points into.
    buffer_value: Option<JSValue>,
}

impl Chunk {
    fn from_js(
        global_object: &JSGlobalObject,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding_value: JSValue,
    ) -> JsResult<Self> {
        let Some(chunk) = chunk else {
            return Ok(Self {
                bytes: StringOrBuffer::EMPTY,
                buffer_value: None,
            });
        };
        let buffer_value = match &chunk {
            StringOrJsBytes::Bytes(bytes) => Some(bytes.to_js()),
            StringOrJsBytes::String(_) => None,
        };
        let mut encoding = Encoding::Utf8;
        // Like Writable.prototype.write: a falsy encoding means the default.
        if !encoding_value.is_falsey() {
            let known = if encoding_value.is_string() {
                Encoding::from_js(encoding_value, global_object)?
            } else {
                None
            };
            encoding = match known {
                Some(e) => e,
                None => {
                    let name = if encoding_value.is_string() {
                        encoding_value.to_bun_string(global_object)?
                    } else {
                        JSGlobalObject::inspect_for_error_message(global_object, encoding_value)?
                    };
                    return Err(global_object
                        .err(
                            ErrorCode::UNKNOWN_ENCODING,
                            format_args!("Unknown encoding: {}", name),
                        )
                        .throw());
                }
            };
        }
        Ok(Self {
            bytes: StringOrBuffer::from_string_or_js_bytes(global_object, chunk, encoding),
            buffer_value,
        })
    }

    fn len(&self) -> usize {
        self.bytes.slice().len()
    }
}

impl NodeHTTPResponse {
    pub(crate) fn abort(&self, cx: &mut JsScope<'_>, is_socket_corked: bool) {
        let global_object = cx.global();
        // A queued response has nothing on the connection. The connection closes at its turn.
        if self.is_done() || !self.flags.get().contains(Flags::CURRENT) {
            return;
        }

        let flags = self.flags.get();
        let fails_writes = flags
            .contains(Flags::IN_LISTENER | Flags::WROTE_WITH_CALLBACK | Flags::CAN_FAIL_WRITES);
        let discards = fails_writes || self.wrote_only_in_this_tick();
        // uws is parsing this socket: it delivers the rest of the read, then closes (on_abort runs then).
        if let Some(raw_response) = self.reader()
            && raw_response.close_after_message_if_parsing(discards)
        {
            if fails_writes {
                self.update_flags(|f| f.insert(Flags::WRITES_FAILED));
            }
            return;
        }

        // The close empties the cork buffer ahead of the flush that is owed.
        let callback_reports_sent = flags.contains(Flags::WROTE_WITH_CALLBACK) && !is_socket_corked;
        if self.auto_flush_ref.is_some()
            && !self.is_socket_closed_or_closing()
            && let Some(raw_response) = self.writer()
            && (callback_reports_sent || !raw_response.state().is_body_ended_by_close())
        {
            raw_response.send_corked();
            if self.is_done() {
                return;
            }
        }

        // Nothing has been sent yet, so send nothing, like Node. Ending the response here would write "200 OK".
        // The caller destroys the socket next, and on_abort runs when it closes.
        if let Some(raw_response) = self.writer()
            && !raw_response.state().is_http_status_called()
        {
            return;
        }

        // Re-arm the poll before marking SOCKET_CLOSED (resume_socket is a no-op
        // once that flag is set) so a paused socket's deferred EOF can fire.
        self.resume_socket();
        // Release the zero-copy pin + owner + GC root while the wrapper is
        // still reachable via the socket (get_this_value() returns ZERO once
        // SOCKET_CLOSED is set).
        self.clear_pending_pinned_write(global_object, JSValue::ZERO);
        self.release_body_slot();
        self.mark_socket_closed();
        if let Some(raw_response) = self.writer() {
            let state = raw_response.state();
            if state.is_http_end_called() {
                return;
            }
        }
        if let Some(raw_response) = self.writer() {
            raw_response.clear_on_writable();
            raw_response.clear_timeout();
            raw_response.abandon();
        }
        self.on_request_complete();
    }

    /// Node corks the socket until the tick after a write, so a destroy in the same tick sends nothing. `flushHeaders()` isn't corked there.
    fn wrote_only_in_this_tick(&self) -> bool {
        let first_tick = Flags::IN_LISTENER | Flags::CURRENT;
        self.flags.get().contains(first_tick) && self.auto_flush_ref.is_none()
    }

    fn get_bytes(&self, global_this: &JSGlobalObject, chunk: &[u8]) -> JSValue {
        if chunk.is_empty() {
            return JSValue::UNDEFINED;
        }
        // No 'error' event carries this failure, so it is reported as an uncaught exception.
        match jsc::ArrayBuffer::create_buffer(global_this, chunk) {
            Ok(b) => b,
            Err(err) => {
                let exc = global_this.take_exception(err);
                let _ = VirtualMachine::get().uncaught_exception(
                    global_this,
                    exc,
                    ErrorOrigin::UncaughtException,
                );
                JSValue::UNDEFINED
            }
        }
    }

    /// The caller of a `last` call holds a ref.
    fn on_data_or_aborted(
        &self,
        chunk: &[u8],
        last: bool,
        event: AbortEvent,
        callback: Option<JSValue>,
    ) {
        scoped_log!(
            NodeHTTPResponse,
            "onDataOrAborted({}, {})",
            chunk.len(),
            last
        );
        if last && event == AbortEvent::None && self.body_read_state.get() == BodyReadState::Pending
        {
            self.body_read_state.set(BodyReadState::Complete);
            self.update_parked();
        }

        if let Some(callback) = callback {
            if callback.is_cell() {
                let vm = VirtualMachine::get();
                let global_this = vm.global();
                let event_loop = vm.event_loop();

                let bytes = self.get_bytes(global_this, chunk);

                event_loop.run_callback(
                    bun_event_loop::ContextId::NONE,
                    callback,
                    global_this,
                    JSValue::UNDEFINED,
                    &[
                        bytes,
                        JSValue::from(last),
                        JSValue::js_number_from_int32(event as u8 as i32),
                    ],
                );
            }
        }

        // The callback can run 'end' -> autoDestroy -> `ondata = undefined`, which drops the ref first.
        if last {
            if self.body_read_ref.has.get() {
                self.body_read_ref.unref(VirtualMachine::get());
            }
            self.mark_request_as_done_if_necessary();
        }
    }

    fn on_data(&self, chunk: &[u8], last: bool) {
        scoped_log!(
            NodeHTTPResponse,
            "onData({} bytes, is_last = {})",
            chunk.len(),
            last as u8
        );

        // Read once: a request that is destroyed over its last bytes is complete too.
        let callback = js::on_data_get_cached(self.get_this_value());
        if !last {
            return self.on_data_or_aborted(chunk, false, AbortEvent::None, callback);
        }
        self.capture_request_trailers();
        let _guard = self.ref_guard();
        if !chunk.is_empty() {
            // Like llhttp's on_body and on_message_complete: ticks and promise jobs run between the last bytes and the end.
            self.on_data_or_aborted(chunk, false, AbortEvent::None, callback);
        }
        self.on_data_or_aborted(b"", true, AbortEvent::None, callback);
    }

    /// Release the pin + GC root + byte owner taken by a zero-copy write.
    /// `js_this` is the wrapper to clear the cached slot on; pass the value
    /// handed in by C++ on terminal paths where `get_this_value()` is already
    /// ZERO, or ZERO to have it looked up. The unpin reads the buffer's value
    /// before the cached-slot clear, so the cell is still GC-rooted when
    /// `dynamicDowncast` touches it.
    fn clear_pending_pinned_write(&self, global_object: &JSGlobalObject, js_this: JSValue) {
        if self.pending_pinned_write_len.take() > 0 {
            let owner = (self.pending_pinned_write_owner).replace(StringOrBuffer::EMPTY);
            if let StringOrBuffer::Buffer(bytes) = &owner {
                bytes.unpin();
            }
            self.pending_pinned_write_hold.set(None);
            drop(owner);
            let this_value = if js_this.is_empty() {
                self.get_this_value()
            } else {
                js_this
            };
            if !this_value.is_empty() {
                js::pending_write_buffer_set_cached(this_value, global_object, JSValue::ZERO);
            }
        }
    }

    fn with_pinned_tail<R>(&self, f: impl FnOnce(&[u8]) -> R) -> R {
        let remaining = self.pending_pinned_write_len.get() as usize;
        let owner = (self.pending_pinned_write_owner).replace(StringOrBuffer::EMPTY);
        let bytes = owner.slice();
        let result = f(&bytes[bytes.len().saturating_sub(remaining)..]);
        self.pending_pinned_write_owner.set(owner);
        result
    }

    /// Copy a pending zero-copy write's tail into the uWS backpressure buffer
    /// so a subsequent write()/end() stays ordered behind it, then release.
    fn spill_pending_pinned_write(&self, global_object: &JSGlobalObject) {
        if self.pending_pinned_write_len.get() == 0 {
            return;
        }
        if let Some(raw) = self.writer() {
            self.with_pinned_tail(|tail| raw.spill_body(tail));
        }
        self.clear_pending_pinned_write(global_object, JSValue::ZERO);
    }

    /// True while the zero-copy tail or the uWS backpressure buffer still holds bytes.
    fn has_unflushed_write(&self) -> bool {
        self.pending_pinned_write_len.get() > 0
            || self
                .reader()
                .is_some_and(|raw| raw.get_buffered_amount() > 0)
    }

    /// Continue a zero-copy write from the stored offset. Returns `true` if
    /// bytes are still outstanding (the caller should wait for another
    /// onWritable before notifying JS).
    fn drain_pending_pinned_write(&self, response: uws::AnyResponse) -> bool {
        if self.pending_pinned_write_len.get() == 0 {
            return false;
        }
        let remaining = self.with_pinned_tail(|tail| {
            tail.len()
                .saturating_sub(response.try_write_body(tail, false))
        });
        if remaining > 0 {
            self.pending_pinned_write_len.set(remaining as c_uint);
            return true;
        }
        self.clear_pending_pinned_write(self.server.global_this(), JSValue::ZERO);
        false
    }

    fn on_drain_corked(&self, offset: u64) {
        scoped_log!(NodeHTTPResponse, "onDrainCorked({})", offset);
        let _guard = self.ref_guard();

        let this_value = self.get_this_value();
        let Some(on_writable) = js::on_writable_get_cached(this_value) else {
            return;
        };
        // Slot may hold UNDEFINED (WantMore) or anything the `.onwritable`
        // setter stored; non-cells can't be callable or AsyncContextFrame,
        // so skip instead of surfacing a spurious "not a function" uncaught.
        if !on_writable.is_cell() {
            return;
        }
        let vm = VirtualMachine::get();
        let global_this = vm.global();
        js::on_writable_set_cached(this_value, global_this, JSValue::ZERO);

        vm.event_loop().run_callback(
            bun_event_loop::ContextId::NONE,
            on_writable,
            global_this,
            JSValue::UNDEFINED,
            &[JSValue::js_number_from_uint64(offset)],
        );
    }

    fn on_drain(&self, offset: u64, response: uws::AnyResponse) -> bool {
        scoped_log!(NodeHTTPResponse, "onDrain({})", offset);

        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            // return false means we don't have anything to drain
            return false;
        }
        if flags.contains(Flags::REQUEST_HAS_COMPLETED) {
            // A registration this response left behind: disarm it so the socket can flush and close.
            response.clear_on_writable();
            return true;
        }

        if flags.contains(Flags::ENDED) {
            if !response.has_fully_drained() {
                // The flush left a TLS batch tail in userspace; the next writable event reports it.
                return true;
            }
            // Armed by end(): the bytes it left buffered are out, so the response has finished.
            let _guard = self.ref_guard();
            response.clear_on_writable();
            self.on_request_complete();
            self.on_drain_corked(offset);
            return true;
        }

        // Partial pinned progress: return false so onWritable's close gate
        // waits (bufferedAmount does not count the pinned tail). Zero progress
        // after the peer's FIN is handed to the buffered path (spill) so the
        // sibling `flushed == 0 && RECEIVED_FIN` close in HttpContext::
        // onWritable decides; without FIN (SSL WANT_READ, ENOBUFS) retries.
        let pinned_before = self.pending_pinned_write_len.get();
        if self.drain_pending_pinned_write(response) {
            if self.pending_pinned_write_len.get() < pinned_before {
                return false;
            }
            if response.state().is_node_received_fin() {
                self.spill_pending_pinned_write(self.server.global_this());
            }
            return true;
        }
        if response.get_buffered_amount() > 0 {
            // The kernel took the tail without the CRLF that ends its chunk.
            return false;
        }

        // Drained: disarm so onEnd's `onWritable != nullptr` probe does not see
        // a stale shim (callOnWritable would restore it); writes re-arm.
        response.clear_on_writable();
        response.corked(|| self.on_drain_corked(offset));
        // return true means we may have something to drain
        true
    }

    /// Disarms the drain callback unless an earlier write still owes a 'drain': that write reported backpressure and its writable event still comes.
    fn disarm_on_writable_unless_owed(
        raw_response: uws::AnyResponse,
        js_this: JSValue,
        global_object: &JSGlobalObject,
    ) {
        if js::on_writable_get_cached(js_this).is_some_and(|callback| callback.is_cell()) {
            return;
        }
        raw_response.clear_on_writable();
        js::on_writable_set_cached(js_this, global_object, JSValue::UNDEFINED);
    }

    fn write_or_end<const IS_END: bool>(
        &self,
        global_object: &JSGlobalObject,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding_value: JSValue,
        callback: JSValue,
        strict_content_length: Option<f64>,
    ) -> JsResult<JSValue> {
        let chunk = Chunk::from_js(global_object, chunk, encoding_value)?;
        self.send::<IS_END>(global_object, chunk, callback, strict_content_length)
    }

    fn check_content_length<const IS_END: bool>(
        &self,
        global_object: &JSGlobalObject,
        chunk_len: usize,
        strict_content_length: Option<f64>,
    ) -> JsResult<()> {
        let Some(content_length) = strict_content_length else {
            return Ok(());
        };
        let content_length = (content_length as i64).max(0) as u64;
        let bytes_written = self.bytes_written.get() + chunk_len;
        let mismatch = if IS_END {
            bytes_written as u64 != content_length
        } else {
            bytes_written as u64 > content_length
        };
        if mismatch {
            return Err(err_throw_content_length_mismatch(
                global_object,
                bytes_written,
                content_length,
            ));
        }
        Ok(())
    }

    /// `strict_content_length` is `None` if the caller has checked it.
    fn send<const IS_END: bool>(
        &self,
        global_object: &JSGlobalObject,
        chunk: Chunk,
        callback_value: JSValue,
        strict_content_length: Option<f64>,
    ) -> JsResult<JSValue> {
        if self.is_requested_completed_or_ended() {
            return err_throw(
                global_object,
                ErrorCode::ERR_STREAM_WRITE_AFTER_END,
                "Stream already ended",
            );
        }

        // Like Node's _writeRaw on a destroyed socket: 'close' has not been emitted yet, so the write is dropped.
        let writer = self.writer();
        if (writer.is_none() && !self.holds()) || self.is_socket_closed_or_closing() {
            return Ok(if IS_END {
                JSValue::UNDEFINED
            } else {
                JSValue::js_number_from_int32(0)
            });
        }
        if writer.is_some_and(|raw_response| !raw_response.state().is_response_pending()) {
            return err_throw(
                global_object,
                ErrorCode::ERR_STREAM_WRITE_AFTER_END,
                "Stream already ended",
            );
        }

        let len = chunk.len();
        scoped_log!(
            NodeHTTPResponse,
            "{}('{}', {})",
            if IS_END { "end" } else { "write" },
            BStr::new(&chunk.bytes.slice()[..len.min(128)]),
            len
        );
        self.check_content_length::<IS_END>(global_object, len, strict_content_length)?;
        let Some(raw_response) = writer else {
            return self.hold_chunk::<IS_END>(global_object, chunk);
        };
        self.bytes_written
            .set(self.bytes_written.get().saturating_add(len));
        let js_this = self.get_this_value();

        if !IS_END && len == 0 {
            // uWS skips an empty write, but Node's _send("") still ends the header section.
            raw_response.flush_headers(false);
            // An empty write looks flushed to uWS; WantMore would disarm the drain that is still owed.
            if self.has_unflushed_write() {
                if !callback_value.is_undefined() {
                    js::on_writable_set_cached(
                        js_this,
                        global_object,
                        callback_value.with_async_context_if_needed(global_object),
                    );
                    raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
                }
                // -0 would not read as negative (backpressure) in JS.
                return Ok(JSValue::js_number_from_int32(-1));
            }
        }

        // A previous zero-copy write's tail must hit the wire before this one;
        // copy it into backpressure so ordering is preserved. No-op when the
        // caller correctly waited for 'drain' (the tail was already consumed).
        self.spill_pending_pinned_write(global_object);

        Ok(if IS_END {
            self.send_last_chunk(js_this, global_object, chunk.bytes.slice())
        } else {
            self.send_chunk(js_this, global_object, chunk, callback_value)
        })
    }

    /// Answers like a socket that took nothing.
    #[cold]
    fn hold_chunk<const IS_END: bool>(
        &self,
        global_object: &JSGlobalObject,
        chunk: Chunk,
    ) -> JsResult<JSValue> {
        let len = chunk.len();
        let bytes = match chunk.buffer_value {
            // A view without an ArrayBuffer has nothing to pin, so `transfer()` would take the bytes.
            Some(buffer) if !buffer.materialize_array_buffer_view_buffer() => {
                return Err(global_object.throw_out_of_memory());
            }
            Some(buffer) => StringOrBuffer::buffer_from_js(global_object, buffer, Flavor::Async)?,
            None => chunk.bytes,
        };
        self.bytes_written
            .set(self.bytes_written.get().saturating_add(len));
        if IS_END {
            self.update_flags(|f| f.insert(Flags::ENDED));
            self.hold(Held::End(bytes));
        } else if len == 0 {
            self.hold(Held::FlushHeaders);
        } else {
            self.hold(Held::Write(bytes));
        }
        Ok(JSValue::js_number(-(len as f64) - 1.0))
    }

    /// Returns `-(len + 1)` while bytes are still buffered. They keep the request in flight until `on_drain()`.
    fn send_last_chunk(
        &self,
        js_this: JSValue,
        global_object: &JSGlobalObject,
        bytes: &[u8],
    ) -> JSValue {
        // A paused socket doesn't report the peer's FIN.
        self.resume_socket();
        if !js_this.is_empty() {
            js::on_aborted_set_cached(js_this, global_object, JSValue::ZERO);
        }
        self.update_flags(|f| f.insert(Flags::ENDED));

        // The connection is read again behind each call that can close the socket.
        if let Some(raw_response) = self.writer()
            && !self.flags.get().contains(Flags::SOCKET_CLOSED)
        {
            let state = raw_response.state();
            raw_response.clear_aborted();
            raw_response.clear_on_writable();
            raw_response.clear_timeout();
            if !state.is_http_write_called() || !bytes.is_empty() {
                raw_response.end(bytes, state.is_http_connection_close());
            } else {
                raw_response.end_stream(state.is_http_connection_close());
            }
        }

        if let Some(raw_response) = self.writer()
            && !self.flags.get().contains(Flags::SOCKET_CLOSED)
            && !raw_response.is_closed()
            && !raw_response.has_fully_drained()
        {
            raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
            return JSValue::js_number(-(bytes.len() as f64) - 1.0);
        }
        self.on_request_complete();

        JSValue::js_number_from_uint64(bytes.len() as u64)
    }

    /// Returns a negative number if the socket didn't take all of it.
    fn send_chunk(
        &self,
        js_this: JSValue,
        global_object: &JSGlobalObject,
        chunk: Chunk,
        callback_value: JSValue,
    ) -> JSValue {
        let Chunk {
            bytes: mut string_or_buffer,
            buffer_value,
        } = chunk;
        let bytes = string_or_buffer.slice();
        let Some(raw_response) = self.writer() else {
            return JSValue::js_number_from_int32(0);
        };

        // Zero-copy path: for writes large enough to spill past the kernel
        // send buffer, hold the user's bytes by reference (pinned
        // ArrayBuffer or WTFStringImpl-backed slice) instead of copying
        // the unwritten tail into the uWS backpressure std::string.
        let bytes_len = bytes.len();
        if bytes_len > PINNED_WRITE_THRESHOLD && bytes_len <= c_uint::MAX as usize {
            scoped_log!(NodeHTTPResponse, "tryWriteBody({} bytes)", bytes_len);
            let consumed = raw_response.try_write_body(bytes, true);
            if consumed >= bytes_len {
                Self::disarm_on_writable_unless_owed(raw_response, js_this, global_object);
                return JSValue::js_number_from_uint64(bytes_len as u64);
            }
            let tail = &bytes[consumed..];
            scoped_log!(
                NodeHTTPResponse,
                "tryWriteBody partial: {} / {}",
                consumed,
                bytes_len
            );
            // For buffers, pin so `transfer()` copies instead of detaching.
            // If a pin can't keep the bytes mapped, copy them into the backpressure buffer instead.
            let is_pinned = match buffer_value {
                Some(buffer_value) => match buffer_value.as_pinned_arraybuffer(global_object) {
                    Some(ab) if ab.can_be_freed_while_pinned() => {
                        ab.unpin();
                        None
                    }
                    Some(ab) => {
                        let hold = bun_jsc::HeldVector::new_if_unpinned(&ab);
                        self.pending_pinned_write_hold.set(hold);
                        Some(ab.pinned)
                    }
                    None => Some(false),
                },
                None => Some(false),
            };
            if let Some(is_pinned) = is_pinned {
                let remaining = tail.len() as c_uint;
                debug_assert!(!is_pinned || matches!(string_or_buffer, StringOrBuffer::Buffer(_)));
                if let StringOrBuffer::Buffer(bytes) = &mut string_or_buffer {
                    bytes.pinned = is_pinned;
                }
                // `string_or_buffer` owns the bytes (WTFStringImpl ref /
                // borrowed ArrayBuffer / encoded Vec); move it so it
                // outlives the write.
                drop(
                    self.pending_pinned_write_owner
                        .replace(core::mem::take(&mut string_or_buffer)),
                );
                self.pending_pinned_write_len.set(remaining);
                if let Some(buffer_value) = buffer_value {
                    js::pending_write_buffer_set_cached(js_this, global_object, buffer_value);
                }
            } else {
                raw_response.spill_body(tail);
            }
            js::on_writable_set_cached(
                js_this,
                global_object,
                if callback_value.is_undefined() {
                    JSValue::UNDEFINED
                } else {
                    callback_value.with_async_context_if_needed(global_object)
                },
            );
            raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
            return JSValue::js_number(-(bytes_len as f64));
        }

        match raw_response.write(bytes) {
            uws::WriteResult::WantMore(written) => {
                Self::disarm_on_writable_unless_owed(raw_response, js_this, global_object);
                JSValue::js_number_from_uint64(written as u64)
            }
            uws::WriteResult::Backpressure(written) => {
                if !callback_value.is_undefined() {
                    js::on_writable_set_cached(
                        js_this,
                        global_object,
                        callback_value.with_async_context_if_needed(global_object),
                    );
                    raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
                }
                JSValue::js_number(-(written as f64))
            }
        }
    }

    pub(crate) fn set_onwritable(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) {
        let (this_value, global_object, value) = (this_value.to_js(), cx.global(), value.to_js());
        // Settable until the response has finished, including while end()'s bytes drain.
        let flags = self.flags.get();
        if flags.intersects(Flags::REQUEST_HAS_COMPLETED | Flags::SOCKET_CLOSED)
            || value.is_undefined_or_null()
        {
            js::on_writable_set_cached(this_value, global_object, JSValue::ZERO);
        } else {
            js::on_writable_set_cached(
                this_value,
                global_object,
                value.with_async_context_if_needed(global_object),
            );
            // A corked write reports WantMore and disarms the drain. The uncork can still leave its bytes in the uWS buffer.
            if self.has_unflushed_write() {
                if let Some(raw_response) = self.writer() {
                    raw_response.on_writable(on_drain_shim, self.as_ctx_ptr());
                }
            }
        }
    }

    pub(crate) fn get_onwritable(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        // Only the armed drain callback of a live response: end() and a close leave the slot as it was.
        if self.is_done() {
            return JSValue::UNDEFINED;
        }
        js::on_writable_get_cached(this_value.to_js())
            .filter(|callback| callback.is_cell())
            .unwrap_or(JSValue::UNDEFINED)
    }

    pub(crate) fn get_onabort(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return JSValue::UNDEFINED;
        }
        js::on_aborted_get_cached(this_value.to_js()).unwrap_or(JSValue::UNDEFINED)
    }

    pub(crate) fn set_onabort(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) {
        let (this_value, global_object, value) = (this_value.to_js(), cx.global(), value.to_js());
        let flags = self.flags.get();
        if flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }

        if self.is_requested_completed_or_ended() || value.is_undefined_or_null() {
            js::on_aborted_set_cached(this_value, global_object, JSValue::ZERO);
        } else {
            js::on_aborted_set_cached(
                this_value,
                global_object,
                value.with_async_context_if_needed(global_object),
            );
        }
    }

    pub(crate) fn get_ondata(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        js::on_data_get_cached(this_value.to_js()).unwrap_or(JSValue::UNDEFINED)
    }

    fn clear_on_data_callback(&self, this_value: JSValue, global_object: &JSGlobalObject) {
        scoped_log!(NodeHTTPResponse, "clearOnDataCallback");
        if self.body_read_state.get() != BodyReadState::None {
            if !this_value.is_empty() {
                js::on_data_set_cached(this_value, global_object, JSValue::UNDEFINED);
            }
            let flags = self.flags.get();
            self.leave_pending(if flags.contains(Flags::SOCKET_CLOSED) {
                BodyReadState::Aborted
            } else {
                BodyReadState::Detached
            });
        }
    }

    pub(crate) fn set_ondata(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) {
        let (this_value, global_object, value) = (this_value.to_js(), cx.global(), value.to_js());
        // Only `.pending` accepts a callback. `.done` means either uSockets delivered last=true or JS
        // previously cleared `ondata` (which already called clearOnData()); either way, there is no
        // more body to read, so don't re-register with uSockets or churn refs.
        let flags = self.flags.get();
        if value.is_undefined_or_null()
            || flags.contains(Flags::SOCKET_CLOSED)
            || self.body_read_state.get() != BodyReadState::Pending
        {
            js::on_data_set_cached(this_value, global_object, JSValue::UNDEFINED);
            if self.leave_pending(BodyReadState::Detached) {
                self.mark_request_as_done_if_necessary();
            }
            return;
        }

        js::on_data_set_cached(
            this_value,
            global_object,
            value.with_async_context_if_needed(global_object),
        );
        if let Some(raw_response) = self.reader() {
            raw_response.on_data(on_data_shim, self.as_ctx_ptr());
        }

        // `body_read_ref` is still held from create(): every unref also leaves `.pending` or parks the request.
        debug_assert!(self.body_read_ref.has.get() != flags.contains(Flags::PARKED));
    }

    pub(crate) fn write(
        &self,
        cx: &mut JsScope<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
        callback: Option<JsLocal<'_, Callable>>,
        strict_content_length: Option<f64>,
    ) -> JsResult<JSValue> {
        self.write_or_end::<false>(
            cx.global(),
            chunk,
            encoding.to_js(),
            callback.map_or(JSValue::UNDEFINED, JsLocal::to_js),
            strict_content_length,
        )
    }

    /// The whole response went through the socket's own `write()`.
    pub(crate) fn end_after_raw_write(&self, cx: &mut JsScope<'_>) {
        if self.is_requested_completed_or_ended() || self.is_socket_closed_or_closing() {
            return;
        }
        self.resume_socket();
        let js_this = self.get_this_value();
        if !js_this.is_empty() {
            js::on_aborted_set_cached(js_this, cx.global(), JSValue::ZERO);
        }
        self.update_flags(|f| f.insert(Flags::ENDED));
        if let Some(raw_response) = self.writer()
            && !self.flags.get().contains(Flags::SOCKET_CLOSED)
            && raw_response.state().is_response_pending()
        {
            raw_response.clear_aborted();
            raw_response.clear_on_writable();
            raw_response.clear_timeout();
            raw_response.end_send_file(0, false);
        }
        self.on_request_complete();
    }

    pub(crate) fn join_next_chunk(&self) {
        if !self.is_socket_closed_or_closing()
            && let Some(raw_response) = self.writer()
        {
            raw_response.join_next_chunk();
        }
    }

    fn on_auto_flush(&self) -> bool {
        if !self.is_socket_closed_or_closing() {
            if let Some(raw_response) = self.writer() {
                raw_response.uncork();
            }
        }
        self.auto_flush_ref.set(None);
        false
    }

    fn register_auto_flush(&self) {
        if self.auto_flush_ref.is_some() {
            return;
        }
        self.auto_flush_ref.set(Some(self.ref_guard()));
        let ctx = ptr::NonNull::new(self.as_ctx_ptr().cast::<c_void>());
        let found_existing = VirtualMachine::get()
            .event_loop()
            .deferred_tasks
            .post_task(ctx, on_auto_flush_trampoline);
        debug_assert!(!found_existing);
    }

    fn unregister_auto_flush(&self) {
        let Some(_auto_flush_ref) = self.auto_flush_ref.take() else {
            return;
        };
        let ctx = ptr::NonNull::new(self.as_ctx_ptr().cast::<c_void>());
        let removed = VirtualMachine::get()
            .event_loop()
            .deferred_tasks
            .unregister_task(ctx);
        debug_assert!(removed);
    }

    pub(crate) fn keep_writes(&self) -> bool {
        self.update_flags(|f| f.remove(Flags::CAN_FAIL_WRITES));
        !self.flags.get().contains(Flags::WRITES_FAILED)
    }

    pub(crate) fn flush_written(&self) {
        if !self.is_done()
            && !self.is_socket_closed_or_closing()
            && let Some(raw_response) = self.writer()
            && raw_response.is_corked()
            && raw_response.state().is_http_write_called()
            && !raw_response.state().is_body_ended_by_close()
        {
            self.register_auto_flush();
        }
    }

    pub(crate) fn flush_for_callback(&self, starts_chunk_buffer: bool) {
        self.flush_headers();
        if self.flags.get().contains(Flags::WROTE_WITH_CALLBACK) {
            return;
        }
        self.update_flags(|f| f.insert(Flags::WROTE_WITH_CALLBACK));
        // No flush is owed for a write that has left already.
        let can_fail = starts_chunk_buffer
            && self.auto_flush_ref.is_some()
            && self
                .writer()
                .is_some_and(|raw| raw.state().is_body_chunked());
        if !can_fail {
            self.keep_writes();
        }
    }

    pub(crate) fn flush_headers(&self) {
        if !self.is_socket_closed_or_closing() {
            if let Some(raw_response) = self.writer() {
                // Don't flush immediately; queue a microtask to uncork the socket.
                raw_response.flush_headers(false);
                if raw_response.is_corked() {
                    self.register_auto_flush();
                }
            } else if self.holds() {
                self.hold(Held::FlushHeaders);
            }
        }
    }

    pub(crate) fn end(
        &self,
        cx: &mut JsScope<'_>,
        chunk: Option<StringOrJsBytes<'_>>,
        encoding: JsLocal<'_>,
        callback: Option<JsLocal<'_, Callable>>,
        strict_content_length: Option<f64>,
    ) -> JsResult<JSValue> {
        self.write_or_end::<true>(
            cx.global(),
            chunk,
            encoding.to_js(),
            callback.map_or(JSValue::UNDEFINED, JsLocal::to_js),
            strict_content_length,
        )
    }

    /// `handle.takeRawHeaders(headers)` — this request's captured header
    /// section materialized into the rawHeaders flat [name, value, ...] array,
    /// or undefined when there were no headers (or they were already taken).
    /// Consumes the captured bytes. `headers` is req.headers when that was
    /// built first.
    pub(crate) fn take_raw_headers<'a>(
        &self,
        cx: &mut JsScope<'a>,
        headers: JsLocal<'a>,
    ) -> bun_jsc::bindgen::Result<'a, JsLocal<'a>> {
        let captured = self.raw_request_headers.take();
        if captured.is_empty() {
            return Ok(JsLocal::UNDEFINED);
        }
        captured.to_array(&cx.heap, headers).map(JsLocal::as_value)
    }

    /// `handle.headersObject()` — `req.headers` from this request's captured
    /// header section, which it leaves to takeRawHeaders, or undefined.
    pub(crate) fn headers_object<'a>(
        &self,
        cx: &mut JsScope<'a>,
    ) -> bun_jsc::bindgen::Result<'a, JsLocal<'a>> {
        let captured = self.raw_request_headers.take();
        if captured.is_empty() {
            return Ok(JsLocal::UNDEFINED);
        }
        let object = captured.to_object(&cx.heap);
        self.raw_request_headers.set(captured);
        Ok(object?.map_or(JsLocal::UNDEFINED, JsLocal::as_value))
    }

    /// `handle.takeRequestTrailers()` — this request's captured trailer section
    /// parsed into a flat [name, value, ...] array, or undefined. Consumes it.
    pub(crate) fn take_request_trailers<'a>(
        &self,
        cx: &mut JsScope<'a>,
        use_insecure_http_parser: bool,
    ) -> bun_jsc::bindgen::Result<'a, JsLocal<'a>> {
        let section = self.request_trailers.replace(Vec::new());
        // Lenient (insecureHTTPParser) servers accept CTL bytes in trailer values on
        // the wire; parse them with the same leniency so they surface on req.trailers.
        let fields = parse_trailers(&section, use_insecure_http_parser);
        if fields.is_empty() {
            return Ok(JsLocal::UNDEFINED);
        }
        let texts = fields.iter().flat_map(|field| [field.name, field.value]);
        cx.heap
            .create_array(texts, |heap, text| {
                Ok(heap.create_latin1_string(text).as_value())
            })
            .map(JsLocal::as_value)
    }

    #[uws::uws_callback(export = "Bun__NodeHTTPResponse_bytesWritten", no_catch)]
    pub(crate) fn get_bytes_written(&self) -> usize {
        self.bytes_written.get()
    }
}

impl NodeHTTPResponse {
    pub(crate) fn set_timeout(&self, seconds: u8) {
        let flags = self.flags.get();
        let Some(raw) = self.writer() else {
            return;
        };
        if flags.contains(Flags::REQUEST_HAS_COMPLETED) || flags.contains(Flags::SOCKET_CLOSED) {
            return;
        }

        raw.timeout(seconds);
    }

    pub(crate) fn finalize(&self) {
        self.this_value.set(JSValue::ZERO);
    }

    /// Hold a ref on `self` for the guard's lifetime (across re-entrant JS).
    #[inline]
    fn ref_guard(&self) -> RefPtr<Self> {
        // SAFETY: `self` is the live heap allocation.
        unsafe { RefPtr::init_ref(self.as_ctx_ptr()) }
    }
}

impl Served for RefPtr<NodeHTTPResponse> {
    fn served_by(&self) -> Option<AnyServer> {
        Some(self.server)
    }
}

impl Drop for NodeHTTPResponse {
    fn drop(&mut self) {
        debug_assert!(!self.body_read_ref.has.get());
        debug_assert!(!self.poll_ref.has.get());
        debug_assert_eq!(self.pending_pinned_write_len.get(), 0);
        let flags = self.flags.get();
        debug_assert!(flags.intersects(Flags::SOCKET_CLOSED | Flags::REQUEST_HAS_COMPLETED));
    }
}

bitflags! {
    /// DISPATCH_* in src/js/node/_http_server.ts.
    struct Dispatch: u32 {
        const CONNECTION_CLOSE      = 1 << 0;
        const CONNECTION_UPGRADE    = 1 << 1;
        const HAS_UPGRADE           = 1 << 2;
        const HAS_HOST              = 1 << 3;
        const HAS_EXPECT            = 1 << 4;
        const EXPECT_CONTINUE       = 1 << 5;
        const HAS_CONTENT_LENGTH    = 1 << 6;
        const HAS_TRANSFER_ENCODING = 1 << 7;
    }
}

/// `/(?:^|\W)100-continue(?:$|\W)/i`
fn expects_continue(value: &[u8]) -> bool {
    const TOKEN: &[u8] = b"100-continue";
    const START: &[u8] = b"100-";
    let is_word =
        |byte: Option<&u8>| byte.is_some_and(|&byte| byte.is_ascii_alphanumeric() || byte == b'_');
    let mut from = 0;
    while let Some(at) = strings::index_of(&value[from..], START) {
        let (before, rest) = value.split_at(from + at);
        if strings::has_prefix_case_insensitive(rest, TOKEN)
            && !is_word(before.last())
            && !is_word(rest.get(TOKEN.len()))
        {
            return true;
        }
        from += at + START.len();
    }
    false
}

/// The bytes for `raw_request_headers`, and what the dispatcher asks of them.
fn capture_headers(request: &bun_http1::request::Request<'_>) -> (CapturedHeaders, Dispatch) {
    let mut bits = Dispatch::empty();
    if request.asks_to_close() || request.ends_connection() {
        bits |= Dispatch::CONNECTION_CLOSE;
    }
    let mut captured = CapturedHeaders::with_room_for(request.fields());
    for Field { name, value } in request.fields() {
        captured.push(name, value);

        if name.eq_ignore_ascii_case(b"host") {
            bits |= Dispatch::HAS_HOST;
        } else if name.eq_ignore_ascii_case(b"expect") {
            bits |= Dispatch::HAS_EXPECT;
            if expects_continue(value) {
                bits |= Dispatch::EXPECT_CONTINUE;
            }
        } else if name.eq_ignore_ascii_case(b"upgrade") && !value.is_empty() {
            bits |= Dispatch::HAS_UPGRADE;
        } else if name.eq_ignore_ascii_case(b"content-length") {
            bits |= Dispatch::HAS_CONTENT_LENGTH;
        } else if name.eq_ignore_ascii_case(b"transfer-encoding") {
            bits |= Dispatch::HAS_TRANSFER_ENCODING;
        }
    }
    // Only read together with HAS_UPGRADE.
    if bits.contains(Dispatch::HAS_UPGRADE)
        && request.has_in_connection_or_proxy_connection(b"upgrade")
    {
        bits |= Dispatch::CONNECTION_UPGRADE;
    }
    (captured, bits)
}

/// # Safety
/// The pointers are valid for the call, and `*node_response_ptr` is null.
/// `response_ptr` is an `HttpResponse<is_ssl>`. The caller registers the result with that response's server socket.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn NodeHTTPResponse__createForJS(
    any_server_tag: u64,
    global_object: &JSGlobalObject,
    has_body: &mut bool,
    hands_off_head: &mut bool,
    dispatch_bits: &mut u32,
    request_ref: &uws_sys::Request,
    is_ssl: i32,
    response_ptr: *mut c_void,
    is_current: bool,
    node_response_ptr: &mut Option<RefPtr<NodeHTTPResponse>>,
) -> JSValue {
    let vm = VirtualMachine::get();
    let method = HttpMethod::which(request_ref.method()).unwrap_or(HttpMethod::OPTIONS);
    // Like llhttp, the framing decides, not the method. CONNECT has no body: no byte after its head is parsed.
    if method != HttpMethod::CONNECT {
        *has_body =
            request_ref.content_length().unwrap_or(0) > 0 || request_ref.has_transfer_encoding();
    }

    let (raw_request_headers, bits) = capture_headers(request_ref.parsed());
    *dispatch_bits = bits.bits();
    // To 'connect', or to 'upgrade' for a request with no body.
    *hands_off_head = method == HttpMethod::CONNECT
        || !*has_body && bits.contains(Dispatch::CONNECTION_UPGRADE | Dispatch::HAS_UPGRADE);

    // SAFETY: fn contract. The server socket sets `SOCKET_CLOSED` when it closes, and calls `take_back_connection`
    // when the connection leaves HTTP. Unchecked invariant of this type: the response must not be used after the
    // connection has left HTTP, or after the tick in which the socket closed.
    let raw_response = unsafe {
        uws::StoredResponse::new(if is_ssl != 0 {
            uws::AnyResponse::SSL(&*response_ptr.cast())
        } else {
            uws::AnyResponse::TCP(&*response_ptr.cast())
        })
    };

    let response = RefPtr::new(NodeHTTPResponse {
        ref_count: bun_ptr::RefCount::init(),
        server: any_server_from_packed(any_server_tag),
        connection: connection::Connection::new(raw_response),
        body_read_state: Cell::new(if *has_body {
            BodyReadState::Pending
        } else {
            BodyReadState::None
        }),
        flags: Cell::new(if !is_current {
            Flags::IN_LISTENER | Flags::HOLDS
        } else if bun_core::node_module_flags::pretends_to_be_node() {
            Flags::IN_LISTENER | Flags::CURRENT | Flags::CAN_FAIL_WRITES
        } else {
            Flags::IN_LISTENER | Flags::CURRENT
        }),
        poll_ref: jsc::Ref::default(),
        body_read_ref: jsc::Ref::default(),
        pending_ref: Cell::new(None),
        promise: Cell::new(None),
        request_trailers: Cell::new(Vec::new()),
        this_value: Cell::new(JSValue::ZERO),
        raw_request_headers: Cell::new(raw_request_headers),
        bytes_written: Cell::new(0),
        pending_pinned_write_len: Cell::new(0),
        pending_pinned_write_owner: Cell::new(crate::node::StringOrBuffer::EMPTY),
        pending_pinned_write_hold: Cell::new(None),
        auto_flush_ref: Cell::new(None),
        held: JsCell::new(None),
    });
    response
        .pending_ref
        .set(Some(PendingRequest::new(response.clone())));

    if *has_body {
        response.body_read_ref.r#ref(vm);
    }
    response.poll_ref.r#ref(vm);
    let js_this = js::to_js(response.clone(), global_object);
    response.this_value.set(js_this);
    *node_response_ptr = Some(response);
    js_this
}
