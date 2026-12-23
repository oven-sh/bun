//! What the connection reports, and how script hears of it.

use std::rc::Rc;

use bun_alloc::AllocError;
use bun_core::{RacyBytes, String as BunString};
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};
use bun_http1::Response;
use bun_jsc::bindgen::{Callable, JsHeap, JsLocal, JsScope, JsWrapper, Result};
use bun_jsc::js_object::Enumerable;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::webcore::{CloseEvent, ErrorEvent, Event, EventName, EventTarget, MessageEvent};
use bun_jsc::{BuiltinName, JSArray, JSGlobalObject, JSObject, JsResult, Stopped, StringJsc as _};
use bun_ptr::RefPtr;
use bun_sys::SystemErrno;
use bun_uws::us_bun_verify_error_t;
use bun_websocket::deflate::Params;
use bun_websocket::frame::Opcode;

use super::client::{Client, ErrorCode};
use super::diagnostics::SocketFailure;
use super::proxy_tunnel::WebSocketProxyTunnel;
use super::request::Shortened;
use super::{
    BinaryType, Connection, Flags, IntoConnection, Object, Route, State, WebSocket, js,
    saturating_add, with_client,
};
use crate::generated_bindgen::web_socket::{
    HandshakeResponse, WsAcceptedUpgrade, WsHandler as Handler,
};
use crate::webcore::{Blob, BlobExt as _};

/// What script throws has been reported.
pub(super) type Completion<T = ()> = core::result::Result<T, Stopped>;

/// The answer of the `ws` module to a 101, which it validates itself.
pub(super) enum HandshakeVerdict {
    Accepted { deflate: Option<Params> },
    NotAccepted,
}

pub(super) enum Failure {
    Reason(ErrorCode),
    /// With the invalid opcode, length or status code.
    Value(ErrorCode, usize),
    ProxyRefused {
        status: u32,
        status_text: BunString,
    },
    Lookup,
    Connect(SystemErrno),
    Read(SystemErrno),
    Tls(us_bun_verify_error_t),
}

impl Failure {
    pub(super) fn reason(&self) -> ErrorCode {
        match *self {
            Self::Reason(reason) | Self::Value(reason, _) => reason,
            Self::ProxyRefused { status: 407, .. } => ErrorCode::ProxyAuthenticationRequired,
            Self::ProxyRefused { .. } => ErrorCode::ProxyConnectFailed,
            Self::Lookup | Self::Connect(_) => ErrorCode::FailedToConnect,
            Self::Read(_) => ErrorCode::Ended,
            Self::Tls(_) => ErrorCode::TlsHandshakeFailed,
        }
    }

    /// It wins over the code of the reason.
    pub(super) fn system_code(&self) -> Option<&'static [u8]> {
        match *self {
            Self::Lookup => Some(b"ENOTFOUND"),
            Self::Connect(errno) | Self::Read(errno) => Some(<&str>::from(errno).as_bytes()),
            Self::Tls(error) if error.error_no != 0 => Some(error.code_bytes()),
            _ => None,
        }
    }

    /// Appended to `error.message`.
    fn detail(&self) -> BunString {
        match self {
            Self::Reason(_) | Self::Lookup | Self::Connect(_) => BunString::EMPTY,
            Self::Value(_, value) => BunString::create_format(format_args!("{value}")),
            Self::ProxyRefused {
                status,
                status_text,
            } => {
                let space = if status_text.is_empty() { "" } else { " " };
                BunString::create_format(format_args!("{status}{space}{status_text}"))
            }
            Self::Read(errno) => {
                BunString::create_format(format_args!("read {}", <&str>::from(errno)))
            }
            Self::Tls(error) => BunString::create_format(format_args!("{error}")),
        }
    }
}

pub(super) struct Ending {
    code: u16,
    reason: BunString,
    was_clean: bool,
    failure: Option<Failure>,
}

pub(super) enum Step {
    ConnectFailed(Failure),
    /// What came with the 101 waits while the socket is paused, and the rest of a chunk while script is being terminated.
    DeliverInitialData,
    /// For a listener that is added right after.
    Open,
    Text(BunString),
    Bytes(BinaryType, Vec<u8>),
    End(Ending),
    PublishSentRequest,
    PublishSocketFailure(SocketFailure),
}

/// It counts in `queued_tasks`.
struct Queued(Rc<WebSocket>);

impl Drop for Queued {
    fn drop(&mut self) {
        self.0.queued_tasks.update(|count| count - 1);
        self.0.keep_object_if_needed();
    }
}

pub(crate) struct WebSocketTask {
    socket: Queued,
    step: Step,
}

impl BoxedTask for WebSocketTask {
    const TAG: TaskTag = task_tag::WebSocket;
    fn release_unrun(self: Box<Self>) {}
    /// Script is called in the context of the socket.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl WebSocketTask {
    pub(crate) fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let socket = &*self.socket.0;
        match self.step {
            Step::ConnectFailed(failure) => {
                socket.finish(0, 1006, BunString::EMPTY, false, Some(failure));
            }
            Step::DeliverInitialData => {
                with_client!(socket, client => client.deliver_initial_data());
            }
            Step::Open => socket.tell(|cx, this| {
                let event = Event::create(&cx.heap, EventName::Open);
                fire(this, cx, event)
            }),
            Step::Text(text) => {
                socket.tell(
                    |cx, this| match has_listeners(this, &cx.heap, EventName::Message) {
                        true => fire_text(this, cx, text),
                        false => Ok(()),
                    },
                )
            }
            Step::Bytes(kind, bytes) => {
                socket.tell(
                    |cx, this| match has_listeners(this, &cx.heap, EventName::Message) {
                        true => fire_bytes(this, cx, EventName::Message, kind, &bytes),
                        false => Ok(()),
                    },
                )
            }
            Step::End(ending) => socket.end(ending),
            Step::PublishSentRequest => {
                socket.tell(|cx, this| socket.publish_sent_request(this, cx));
            }
            Step::PublishSocketFailure(failure) => {
                socket.tell(|cx, this| socket.publish_socket_failure(this, cx, failure));
            }
        }
        JsHeap::from_global(global).check_termination()
    }
}

/// In the async context that the socket was made in.
fn fire<'a>(this: Object<'a>, cx: &mut JsScope<'a>, event: JsWrapper<'a, Event>) -> Completion {
    let stores = js::async_context(this, &cx.heap);
    cx.with_async_context(stores, |cx| EventTarget::fire(this.base(), cx, event))
}

fn fire_message<'a>(
    this: Object<'a>,
    cx: &mut JsScope<'a>,
    name: EventName,
    data: JsLocal<'a>,
) -> Completion {
    let event = MessageEvent::create(&cx.heap, name, data);
    if let Some(origin) = js::origin(this, &cx.heap) {
        MessageEvent::set_origin(event, &cx.heap, origin);
    }
    fire(this, cx, event.base())
}

fn fire_text<'a>(this: Object<'a>, cx: &mut JsScope<'a>, text: BunString) -> Completion {
    let text = cx.heap.create_string(text);
    match allocated(cx, text)? {
        Some(text) => fire_message(this, cx, EventName::Message, text.as_value()),
        None => Ok(()),
    }
}

fn fire_bytes<'a>(
    this: Object<'a>,
    cx: &mut JsScope<'a>,
    name: EventName,
    kind: BinaryType,
    bytes: &[u8],
) -> Completion {
    let data = match kind {
        BinaryType::NodeBuffer => cx.heap.create_buffer(bytes).map(JsLocal::as_value),
        BinaryType::ArrayBuffer => (cx.heap.try_create_array_buffer(bytes.into()))
            .map(JsLocal::as_value)
            .ok_or_else(|| AllocError.into()),
        BinaryType::Blob => create_blob(cx, bytes),
    };
    match allocated(cx, data)? {
        Some(data) => fire_message(this, cx, name, data),
        None => fire_allocation_failure(this, cx),
    }
}

fn fire_allocation_failure<'a>(this: Object<'a>, cx: &mut JsScope<'a>) -> Completion {
    let message = (cx.heap).create_latin1_string(b"Failed to allocate memory for binary data");
    let event = ErrorEvent::create(&cx.heap, message, JsLocal::NULL);
    fire(this, cx, event)
}

fn has_listeners<'a>(this: Object<'a>, heap: &JsHeap<'a>, name: EventName) -> bool {
    this.base().payload_guard().has_listeners(heap, name)
}

/// `None` if it could not be allocated.
pub(super) fn allocated<'a, T>(
    cx: &mut JsScope<'a>,
    result: Result<'a, T>,
) -> Completion<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error) => {
            let error = error.into_js_error(cx.global());
            cx.catch(error).map(|()| None)
        }
    }
}

/// Names and values take turns.
pub(super) fn create_fields<'a, 'h>(
    heap: &JsHeap<'a>,
    fields: impl Iterator<Item = bun_http_types::ETag::Header<'h>>,
    mut convert: impl FnMut(&[u8]) -> Result<'a, JsLocal<'a>>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    let parts = fields.flat_map(|it| [it.name(), it.value()]);
    heap.create_array(parts, |_, it| convert(it))
}

fn create_blob<'a>(cx: &mut JsScope<'a>, bytes: &[u8]) -> Result<'a, JsLocal<'a>> {
    let copy = RacyBytes::from(bytes).try_to_vec()?;
    let blob = Blob::create_with_bytes_and_allocator(copy, false).into_js(cx.global());
    Ok(JsLocal::new(&cx.heap, blob))
}

fn extensions_for(params: Params) -> BunString {
    let bits = |name: &str, bits: u8| match bits {
        Params::MAX_WINDOW_BITS => String::new(),
        _ => format!("; {name}_max_window_bits={bits}"),
    };
    BunString::create_format(format_args!(
        "permessage-deflate{}{}{}{}",
        match params.server_no_context_takeover {
            0 => "",
            _ => "; server_no_context_takeover",
        },
        match params.client_no_context_takeover {
            0 => "",
            _ => "; client_no_context_takeover",
        },
        bits("server", params.server_max_window_bits),
        bits("client", params.client_max_window_bits),
    ))
}

impl WebSocket {
    pub(super) fn queue(&self, step: Step) {
        if self.context.is_destroyed() {
            return;
        }
        let socket = Queued(self.this.upgrade().expect("it is borrowed from a ref"));
        self.queued_tasks.update(|count| count + 1);
        self.keep_object_if_needed();
        let task = Task::from_boxed(Box::new(WebSocketTask { socket, step }));
        VirtualMachine::get().event_loop().enqueue_task(task);
    }

    /// A termination is left pending for the script that called into the socket, if any did.
    #[inline]
    pub(super) fn ask<R>(
        &self,
        f: impl for<'a> FnOnce(&mut JsScope<'a>, Object<'a>) -> Completion<Option<R>>,
    ) -> Option<R> {
        self.context.with_scope(|cx| {
            let this = self.object(&cx.heap)?;
            if cx.heap.has_pending_termination() {
                return None;
            }
            f(cx, this).unwrap_or_else(|stopped| {
                stopped.throw(cx.global());
                None
            })
        })?
    }

    #[inline]
    fn tell(&self, f: impl for<'a> FnOnce(&mut JsScope<'a>, Object<'a>) -> Completion) {
        self.ask(|cx, this| f(cx, this).map(Some));
    }

    /// `None` if it threw or was not called.
    pub(super) fn call<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        function: JsLocal<'a, Callable>,
        receiver: JsLocal<'a>,
        arguments: &[JsLocal<'a>],
    ) -> Completion<Option<JsLocal<'a>>> {
        if self.context.is_js_execution_forbidden() {
            return Ok(None);
        }
        let stores = js::async_context(this, &cx.heap);
        cx.with_async_context(stores, |cx| {
            (self.context).enter(cx, |cx| function.call_or_report(cx, receiver, arguments))
        })
    }

    fn call_handler<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        handler: Handler,
        arguments: &[JsLocal<'a>],
    ) -> Completion<Option<JsLocal<'a>>> {
        let heap = &cx.heap;
        let function = (js::handlers(this, heap))
            .and_then(|it| it.get_direct(heap, handler.to_js_string(heap)))
            .and_then(JsLocal::as_callable);
        match function.zip(js::owner(this, heap)) {
            Some((function, owner)) => self.call(this, cx, function, owner.as_value(), arguments),
            None => Ok(None),
        }
    }

    fn tell_handler(&self, handler: Handler) {
        self.ask(|cx, this| Ok(self.call_handler(this, cx, handler, &[])?.map(drop)));
    }

    fn give_handler(&self, handler: Handler, bytes: &[u8], is_binary: Option<bool>) {
        self.tell(|cx, this| {
            let buffer = cx.heap.create_buffer(bytes);
            let Some(buffer) = allocated(cx, buffer)?.map(JsLocal::as_value) else {
                let failure = Failure::Reason(ErrorCode::FailedToAllocateMemory);
                return self.report_failure(this, cx, &failure);
            };
            match is_binary.map(JsLocal::boolean) {
                Some(is_binary) => self.call_handler(this, cx, handler, &[buffer, is_binary])?,
                None => self.call_handler(this, cx, handler, &[buffer])?,
            };
            Ok(())
        });
    }

    fn set_extensions(&self, deflate: Option<Params>) {
        let Some(extensions) = deflate.map(extensions_for) else {
            return;
        };
        self.tell(|cx, this| {
            let extensions = cx.heap.create_string(extensions);
            if let Some(extensions) = allocated(cx, extensions)? {
                js::set_extensions(this, &cx.heap, extensions);
            }
            Ok(())
        });
    }

    pub(super) fn set_protocol(&self, protocol: &[u8]) {
        self.tell(|cx, this| {
            js::set_protocol(this, &cx.heap, cx.heap.create_latin1_string(protocol));
            Ok(())
        });
    }

    /// `None`: the socket was closed or shut down by the time the 101 was parsed.
    pub(super) fn did_connect<const SSL: bool>(
        &self,
        client: Option<RefPtr<Client<SSL>>>,
        deflate: Option<Params>,
    ) where
        Client<SSL>: IntoConnection,
    {
        let scope = VirtualMachine::get().enter_event_loop_scope();
        self.set_extensions(deflate);
        let Some(client) = client else {
            return self.did_fail(Failure::Reason(ErrorCode::Ended), 0);
        };
        self.connection.replace(client.clone().into_connection());
        self.did_open();
        // What came with the 101 is parsed after the microtasks of `open`.
        drop(scope);
        client.deliver_initial_data();
    }

    pub(super) fn did_connect_with_tunnel(
        &self,
        tunnel: &RefPtr<WebSocketProxyTunnel>,
        buffered_data: &[u8],
        deflate: Option<Params>,
    ) {
        let client = Client::init_with_tunnel(self, tunnel.clone(), buffered_data, deflate);
        tunnel.set_connected_websocket(client.clone());
        self.did_connect(Some(client), deflate);
    }

    fn did_open(&self) {
        if self.state.get() != State::Connecting {
            return with_client!(self, client => client.cancel());
        }
        if self.has(Flags::PAUSED) {
            self.apply_pause();
        }
        if self.has(Flags::UNREFED) {
            self.set_ref(false);
        }
        self.state.set(State::Open);
        if let Some(native) = self.native.handlers() {
            return JsScope::of(VirtualMachine::get().global(), native.on_open);
        }
        let handshake = self.take_accepted_handshake();
        self.tell(|cx, this| {
            if self.is_ws_mode() {
                self.call_handler(this, cx, Handler::Open, &[])?;
            } else if has_listeners(this, &cx.heap, EventName::Open) {
                let event = Event::create(&cx.heap, EventName::Open);
                fire(this, cx, event)?;
            } else {
                self.queue(Step::Open);
            }
            handshake.map_or(Ok(()), |it| self.publish_open(this, cx, &it))
        });
    }

    /// Text goes to [`did_receive_frame`](Self::did_receive_frame) too.
    #[inline]
    pub(super) fn takes_text_as_utf8(&self) -> bool {
        self.is_ws_mode() || self.native.handlers().is_some()
    }

    pub(super) fn did_receive_text(&self, text: BunString) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        if self.state.get() != State::Open {
            return;
        }
        self.tell(|cx, this| {
            if has_listeners(this, &cx.heap, EventName::Message) {
                return fire_text(this, cx, text);
            }
            self.queue(Step::Text(text));
            Ok(())
        });
    }

    pub(super) fn did_receive_frame(&self, opcode: Opcode, payload: &[u8]) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        if !self.dispatches_frames() {
            return;
        }
        let (name, handler) = match opcode {
            Opcode::Ping => (EventName::Ping, Handler::Ping),
            Opcode::Pong => (EventName::Pong, Handler::Pong),
            _ => (EventName::Message, Handler::Message),
        };
        if self.is_ws_mode() {
            let is_binary = (!opcode.is_control()).then_some(opcode == Opcode::Binary);
            return self.give_handler(handler, payload, is_binary);
        }
        if let Some(native) = self.native.handlers() {
            if opcode == Opcode::Text {
                JsScope::of(VirtualMachine::get().global(), |cx| {
                    (native.on_text)(cx, payload)
                });
            }
            return;
        }
        self.tell(|cx, this| {
            let (kind, is_heard) = (self.binary_type.get(), has_listeners(this, &cx.heap, name));
            if is_heard {
                fire_bytes(this, cx, name, kind, payload)?;
            }
            // These are not queued: a peer that floods them would grow the queue without limit.
            if opcode.is_control() {
                return self.publish_ping_or_pong(this, cx, opcode, payload);
            }
            if !is_heard {
                match RacyBytes::from(payload).try_to_vec() {
                    Ok(copy) => self.queue(Step::Bytes(kind, copy)),
                    Err(AllocError) => fire_allocation_failure(this, cx)?,
                }
            }
            Ok(())
        });
    }

    pub(super) fn did_drain(&self) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        if self.state.get() != State::Closed {
            self.tell_handler(Handler::Drain);
        }
    }

    // Only script enters a client on a stream, so these three do not enter the event loop.

    pub(super) fn stream_write(&self, bytes: &[u8]) {
        self.give_handler(Handler::Write, bytes, None);
    }

    pub(super) fn stream_end(&self) {
        self.tell_handler(Handler::End);
    }

    pub(super) fn stream_destroy(&self) {
        self.tell_handler(Handler::Destroy);
    }

    pub(super) fn did_receive_handshake_response(
        &self,
        response: &Response,
        is_upgrade: bool,
        body: &[u8],
    ) -> HandshakeVerdict {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        let status = u16::try_from(response.status_code).unwrap_or(0);
        let verdict = self.ask(|cx, this| {
            self.publish_response(this, cx, status, response)?;
            if self.state.get() != State::Connecting
                || !(self.is_ws_mode() || has_listeners(this, &cx.heap, EventName::Handshake))
            {
                return Ok(None);
            }
            let heap = &cx.heap;
            let raw_headers = create_fields(heap, response.headers.iter(), |it| {
                Ok(heap.create_latin1_string(it).as_value())
            });
            let Some(raw_headers) = allocated(cx, raw_headers)? else {
                return Ok(None);
            };
            let status_message = cx.heap.create_latin1_string(response.status_text());
            if !self.is_ws_mode() {
                let data = cx.heap.create_buffer(body).and_then(|body| {
                    let data = HandshakeResponse {
                        status_code: status,
                        status_message,
                        raw_headers,
                        body,
                    };
                    data.into_js(&cx.heap)
                });
                if let Some(data) = allocated(cx, data)? {
                    fire_message(this, cx, EventName::Handshake, data)?;
                }
                return Ok(None);
            }
            let arguments = [
                JsLocal::int32(status.into()),
                status_message.as_value(),
                raw_headers.as_value(),
                JsLocal::boolean(is_upgrade),
            ];
            let answer = self.call_handler(this, cx, Handler::Handshake, &arguments)?;
            let Some(answer) = answer.and_then(JsLocal::downcast::<JSObject>) else {
                return Ok(None);
            };
            match WsAcceptedUpgrade::from_js(cx.global(), answer.to_js()) {
                Ok(accepted) => Ok(Some(HandshakeVerdict::Accepted {
                    deflate: accepted.deflate.as_ref().map(Params::from),
                })),
                Err(error) => cx.catch(error).map(|()| None),
            }
        });
        verdict.unwrap_or(HandshakeVerdict::NotAccepted)
    }

    /// A decoded part of the body of a response that is no upgrade.
    pub(super) fn did_receive_response_body(&self, chunk: &[u8]) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        self.give_handler(Handler::Body, chunk, None);
    }

    /// It is the last that the `ws` module hears.
    pub(super) fn did_end_response_body(&self, was_aborted: bool, was_reset: bool) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        self.connection.take();
        if self.state.replace(State::Closed) == State::Closed {
            return;
        }
        self.tell(|cx, this| {
            let (aborted, reset) = (JsLocal::boolean(was_aborted), JsLocal::boolean(was_reset));
            let result =
                self.call_handler(this, cx, Handler::Body, &[JsLocal::NULL, aborted, reset]);
            js::clear_async_context(this);
            result.map(drop)
        });
        self.keep_object_if_needed();
    }

    /// `code` is 1005 if the Close frame of the peer has none.
    pub(super) fn did_start_closing_handshake(&self, code: u16, reason: BunString) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        if self.state.get() == State::Closed {
            return;
        }
        self.state.set(State::Closing);
        if !self.is_ws_mode() {
            return;
        }
        self.tell(|cx, this| {
            let reason = cx.heap.create_string(reason);
            if let Some(reason) = allocated(cx, reason)? {
                let arguments = [JsLocal::int32(code.into()), reason.as_value()];
                self.call_handler(this, cx, Handler::Conclude, &arguments)?;
            }
            Ok(())
        });
    }

    pub(super) fn did_close(&self, code: u16, reason: BunString, was_clean: bool, unsent: usize) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        self.finish(unsent, code, reason, was_clean, None);
    }

    /// The connection is closed already.
    pub(super) fn did_fail(&self, failure: Failure, unsent: usize) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        self.finish(unsent, 1006, BunString::EMPTY, false, Some(failure));
    }

    /// For the `ws` module. [`did_close`](Self::did_close) follows.
    pub(super) fn did_error(&self, failure: &Failure) {
        let _scope = VirtualMachine::get().enter_event_loop_scope();
        if self.state.get() == State::Closed {
            return;
        }
        self.state.set(State::Closing);
        self.tell(|cx, this| self.report_failure(this, cx, failure));
    }

    pub(super) fn finish(
        &self,
        unsent: usize,
        code: u16,
        reason: BunString,
        was_clean: bool,
        failure: Option<Failure>,
    ) {
        self.connection.take();
        if self.state.get() == State::Closed {
            return;
        }
        self.never_sent.update(|sum| saturating_add(sum, unsent));
        self.state.set(State::Closing);
        let ending = Ending {
            code,
            reason,
            was_clean,
            failure,
        };
        match self.route {
            // The stream closes a tick later, and needs the code by then.
            Route::Stream => self.end(ending),
            _ => self.queue(Step::End(ending)),
        }
        self.native.release_socket();
    }

    fn end(&self, ending: Ending) {
        if self.state.replace(State::Closed) == State::Closed {
            return;
        }
        if let Some(native) = self.native.handlers() {
            let global = VirtualMachine::get().global();
            return JsScope::of(global, |cx| (native.on_close)(cx, ending.code));
        }
        self.tell(|cx, this| {
            let result = self.report_ending(this, cx, ending);
            js::clear_async_context(this);
            result
        });
    }

    fn report_ending<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        ending: Ending,
    ) -> Completion {
        if let Some(failure) = &ending.failure {
            self.report_failure(this, cx, failure)?;
        }
        let reason = cx.heap.create_string(ending.reason);
        let reason = allocated(cx, reason)?.unwrap_or_else(|| cx.heap.empty_string());
        if self.is_ws_mode() {
            let (code, was_clean) = (ending.code.into(), JsLocal::boolean(ending.was_clean));
            let arguments = [JsLocal::int32(code), reason.as_value(), was_clean];
            return (self.call_handler(this, cx, Handler::Close, &arguments)).map(drop);
        }
        let event = CloseEvent::create(&cx.heap, ending.was_clean, ending.code, reason);
        fire(this, cx, event)?;
        self.publish_close(this, cx, ending.code, reason)
    }

    fn report_failure<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        failure: &Failure,
    ) -> Completion {
        let (reason, detail) = (failure.reason(), failure.detail());
        let message = BunString::create_format(format_args!(
            "WebSocket connection to '{}' failed: {}{}{}",
            Shortened(&self.url_without_credentials),
            reason,
            if detail.is_empty() { "" } else { ": " },
            detail,
        ));
        let code = failure.system_code();
        let code = BunString::static_(code.unwrap_or_else(|| reason.code().as_bytes()));
        let error = message.to_error_instance(cx.global());
        let error = JsLocal::new(&cx.heap, error);
        for (key, value) in [(BuiltinName::code, code), (BuiltinName::detail, detail)] {
            if !value.is_empty() {
                let value = cx.heap.create_string(value);
                if let Some((error, value)) =
                    error.downcast::<JSObject>().zip(allocated(cx, value)?)
                {
                    error.define(&cx.heap, key, value, Enumerable::Yes);
                }
            }
        }
        if self.is_ws_mode() {
            // `NO_PROXY` can overrule the option, so script cannot tell.
            let is_proxied = matches!(self.route, Route::ProxyPlain | Route::ProxyTls);
            let is_read = matches!(failure, Failure::Read(_));
            let arguments = [
                error,
                JsLocal::boolean(is_proxied),
                JsLocal::boolean(is_read),
            ];
            return (self.call_handler(this, cx, Handler::Error, &arguments)).map(drop);
        }
        self.publish_request_error(this, cx, failure, error)?;
        let message = cx.heap.create_string(message);
        let message = allocated(cx, message)?.unwrap_or_else(|| cx.heap.empty_string());
        let event = ErrorEvent::create(&cx.heap, message, error);
        fire(this, cx, event)
    }
}
