//! What a socket publishes to `node:diagnostics_channel`. See `internal/undici_channels.ts`.

use core::net::SocketAddr;

use bun_http::Headers;
use bun_http_types::ETag::Header;
use bun_http1::Response;
use bun_jsc::bindgen::{Callable, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::system_error::verify_error_to_js;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{DOMExceptionCode, JSArray, JSObject, JSString, JSValue, JsResult, WeakDomContext};
use bun_url::whatwg::URL;
use bun_uws::{SocketTCP, us_bun_verify_error_t};
use bun_websocket::frame::Opcode;

use super::client::ErrorCode;
use super::events::{Completion, Failure, Step, allocated, create_fields};
use super::request::{Request, isomorphic_encode};
use super::{Connection, Flags, Object, WebSocket, js, with_client};
use crate::socket::socket_body::Bun__socketReadErrorFromCloseCode;
use crate::webcore::fetch::fetch_trace::{self, RequestEvent};

/// Keep in sync with internal/undici_channels.ts
#[derive(Clone, Copy)]
enum SocketEvent {
    Open,
    Close,
    SocketError,
    TlsError,
    Ping,
    Pong,
}

pub(super) struct SentRequest {
    head: Box<[u8]>,
    remote: Option<SocketAddr>,
    local: Option<SocketAddr>,
}

pub(super) struct AcceptedHandshake {
    status_text: Box<[u8]>,
    headers: Headers,
    local: Option<SocketAddr>,
}

/// What the socket was doing when it failed.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Direction {
    Read,
    Write,
}

#[derive(Clone, Copy)]
pub(super) enum SocketFailure {
    Io {
        close_code: i32,
        direction: Direction,
    },
    Tls(us_bun_verify_error_t),
}

fn step<'a>(event: RequestEvent) -> JsLocal<'a> {
    JsLocal::int32(event as i32)
}

fn address_to_js<'a>(heap: &JsHeap<'a>, address: Option<SocketAddr>) -> (JsLocal<'a>, JsLocal<'a>) {
    address.map_or((JsLocal::UNDEFINED, JsLocal::UNDEFINED), |it| {
        let ip = heap.create_latin1_string(it.ip().to_string().as_bytes());
        (ip.as_value(), JsLocal::int32(it.port().into()))
    })
}

fn create_strings<'a, 'h>(
    heap: &JsHeap<'a>,
    fields: impl Iterator<Item = Header<'h>>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    create_fields(heap, fields, |it| {
        Ok(heap.try_create_latin1_string(it)?.as_value())
    })
}

fn call_for_constructor<'a>(
    cx: &mut JsScope<'a>,
    function: JSValue,
    arguments: &[JsLocal<'a>],
) -> JsResult<JsLocal<'a>> {
    let arguments = JsLocal::to_js_slice(arguments);
    let result = function.call_for_running_script(cx.global(), JSValue::UNDEFINED, arguments)?;
    Ok(JsLocal::new(&cx.heap, result))
}

/// `None` if nobody is subscribed to the steps of the opening handshake.
pub(super) fn create_request_tracer<'a>(
    cx: &mut JsScope<'a>,
    context: &WeakDomContext,
) -> JsResult<Option<JsLocal<'a, Callable>>> {
    match fetch_trace::hook(cx.global()).filter(|_| !context.is_stopped()) {
        Some(hook) => Ok(call_for_constructor(cx.default_realm(), hook, &[])?.as_callable()),
        None => Ok(None),
    }
}

/// Subscribers can change the headers.
#[cold]
pub(super) fn publish_request<'a>(
    cx: &mut JsScope<'a>,
    tracer: JsLocal<'a, Callable>,
    url: &URL,
    request: &mut Request,
) -> Result<'a, ()> {
    if request.headers.get(b"Sec-WebSocket-Key").is_none() {
        let nonce: [u8; 16] = VirtualMachine::get().rare_data().entropy();
        (request.headers).append(b"Sec-WebSocket-Key", &bun_base64::encode_alloc(&nonce));
    }
    // What `build_request_body` adds.
    let (extensions, authorization) = (&request.extensions, &request.authorization);
    let defaults = [
        Header::new(b"Upgrade", b"websocket"),
        Header::new(b"Sec-WebSocket-Version", b"13"),
        Header::new(
            b"Sec-WebSocket-Extensions",
            extensions.as_deref().unwrap_or_default(),
        ),
        Header::new(b"Sec-WebSocket-Protocol", &request.protocols),
        Header::new(
            b"Authorization",
            authorization.as_deref().unwrap_or_default(),
        ),
    ];
    let defaults = (defaults.into_iter())
        .filter(|it| !it.value().is_empty() && request.headers.get(it.name()).is_none());
    let heap = &cx.heap;
    let fields = create_strings(heap, request.headers.iter().chain(defaults))?;
    let scheme = request.scheme.url_prefix();
    let origin = match url.host().is_empty() {
        true => [scheme, &request.host].concat(),
        false => [scheme, &url.hostname().to_utf8()].concat(),
    };
    let arguments = [
        step(RequestEvent::Create),
        heap.create_latin1_string(b"GET").as_value(),
        heap.try_create_latin1_string(&origin)?.as_value(),
        heap.try_create_latin1_string(&request.resource)?.as_value(),
        fields.as_value(),
        JsLocal::boolean(false),
        JsLocal::NULL,
    ];
    let changed = call_for_constructor(cx, tracer.to_js(), &arguments)?;
    // `writeFields()` has validated them.
    if let Some(changed) = changed.downcast::<JSArray>() {
        let global = cx.global();
        let field = |index| -> JsResult<Vec<u8>> {
            let field = JSObject::get_index(changed.to_js(), global, index)?;
            Ok(isomorphic_encode(&field.to_bun_string(global)?))
        };
        request.headers = Headers::default();
        for pair in 0..changed.length() / 2 {
            (request.headers).append(&field(pair * 2)?, &field(pair * 2 + 1)?);
        }
    }
    call_for_constructor(cx, tracer.to_js(), &[step(RequestEvent::Connecting)])?;
    Ok(())
}

impl WebSocket {
    /// `None` if nobody is subscribed.
    fn hook(&self) -> Option<JSValue> {
        if self.is_ws_mode() || self.native.handlers().is_some() {
            return None;
        }
        let hook = (self.context)
            .with_scope(|cx| bun_jsc::cpp::Bun__webSocketDiagnosticsHook(cx.global()));
        hook.filter(|it| !it.is_empty())
    }

    fn publish<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        function: JsLocal<'a, Callable>,
        arguments: &[JsLocal<'a>],
    ) -> Completion {
        (self.call(this, cx, function, JsLocal::UNDEFINED, arguments)).map(drop)
    }

    fn hook_in<'a>(&self, heap: &JsHeap<'a>) -> Option<JsLocal<'a, Callable>> {
        JsLocal::new(heap, self.hook()?).as_callable()
    }

    fn take_tracer<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Option<JsLocal<'a, Callable>> {
        let tracer = js::request_tracer(this, heap);
        js::clear_request_tracer(this);
        self.set(Flags::IS_TRACED, false);
        tracer
    }

    /// It runs no script.
    pub(super) fn will_send_request(&self, request: &[u8], socket: SocketTCP<'_>) {
        let Some((head, _)) = request.split_last_chunk::<2>() else {
            return;
        };
        // The end of a TLS renegotiation gets here too.
        if !self.has(Flags::IS_TRACED) || self.set(Flags::DID_SEND_REQUEST, true) {
            return;
        }
        self.sent_request.set(Some(Box::new(SentRequest {
            head: head.into(),
            remote: socket.remote_endpoint(),
            local: socket.local_endpoint(),
        })));
        self.queue(Step::PublishSentRequest);
    }

    pub(super) fn publish_sent_request<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
    ) -> Completion {
        let heap = &cx.heap;
        let request = self.sent_request.take();
        let Some((request, tracer)) = request.zip(js::request_tracer(this, heap)) else {
            return Ok(());
        };
        let (remote_address, remote_port) = address_to_js(heap, request.remote);
        let (local_address, local_port) = address_to_js(heap, request.local);
        let arguments = [
            step(RequestEvent::HeadSent),
            heap.create_latin1_string(&request.head).as_value(),
            JsLocal::int32(1),
            remote_address,
            remote_port,
            local_address,
            local_port,
        ];
        self.publish(this, cx, tracer, &arguments)?;
        self.publish(this, cx, tracer, &[step(RequestEvent::BodySent)])
    }

    pub(super) fn publish_response<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        status: u16,
        response: &Response,
    ) -> Completion {
        if status == 101 && self.hook().is_some() {
            let handshake = AcceptedHandshake {
                status_text: response.status_text().into(),
                headers: Headers::copy_of(response.headers.iter()),
                local: None,
            };
            self.accepted_handshake.set(Some(Box::new(handshake)));
        }
        // The response can arrive in the read that ends the TLS handshake.
        self.publish_sent_request(this, cx)?;
        let Some(tracer) = self.take_tracer(this, &cx.heap) else {
            return Ok(());
        };
        let heap = &cx.heap;
        let values = heap
            .create_utf8_string(response.status_text())
            .and_then(|text| {
                let fields = create_fields(heap, response.headers.iter(), |it| {
                    Ok(heap.create_buffer(it)?.as_value())
                });
                Ok((text, fields?))
            });
        let Some((status_text, fields)) = allocated(cx, values)? else {
            return Ok(());
        };
        let arguments = [
            step(RequestEvent::ResponseHead),
            JsLocal::int32(status.into()),
            status_text.as_value(),
            fields.as_value(),
        ];
        self.publish(this, cx, tracer, &arguments)?;
        self.publish(this, cx, tracer, &[step(RequestEvent::ResponseEnd)])
    }

    pub(super) fn publish_request_error<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        failure: &Failure,
        error: JsLocal<'a>,
    ) -> Completion {
        let Some(tracer) = self.take_tracer(this, &cx.heap) else {
            return Ok(());
        };
        let is_cancellation = failure.reason() == ErrorCode::ClosedWhileConnecting;
        let error = match is_cancellation {
            true => cx.heap.create_dom_exception(
                DOMExceptionCode::AbortError,
                format_args!("The operation was aborted."),
            ),
            false => error,
        };
        let is_cancellation = JsLocal::boolean(is_cancellation);
        let arguments = [step(RequestEvent::Error), error, is_cancellation];
        self.publish(this, cx, tracer, &arguments)
    }

    /// Before a listener can close the socket.
    pub(super) fn take_accepted_handshake(&self) -> Option<Box<AcceptedHandshake>> {
        let mut handshake = self.accepted_handshake.take()?;
        handshake.local = with_client!(self, client => client.local_address());
        Some(handshake)
    }

    pub(super) fn publish_open<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        handshake: &AcceptedHandshake,
    ) -> Completion {
        let heap = &cx.heap;
        let Some(hook) = self.hook_in(heap) else {
            return Ok(());
        };
        let values = (heap.create_utf8_string(&handshake.status_text))
            .and_then(|text| Ok((text, create_strings(heap, handshake.headers.iter())?)));
        let Some((status_text, fields)) = allocated(cx, values)? else {
            return Ok(());
        };
        let (address, port) = address_to_js(&cx.heap, handshake.local);
        let arguments = [
            JsLocal::int32(SocketEvent::Open as i32),
            this.as_value().as_value(),
            JsLocal::int32(101),
            status_text.as_value(),
            fields.as_value(),
            address,
            port,
        ];
        self.publish(this, cx, hook, &arguments)
    }

    pub(super) fn publish_close<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        code: u16,
        reason: JsLocal<'a, JSString>,
    ) -> Completion {
        let Some(hook) = self.hook_in(&cx.heap) else {
            return Ok(());
        };
        let arguments = [
            JsLocal::int32(SocketEvent::Close as i32),
            this.as_value().as_value(),
            JsLocal::int32(code.into()),
            reason.as_value(),
        ];
        self.publish(this, cx, hook, &arguments)
    }

    pub(super) fn publish_ping_or_pong<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        opcode: Opcode,
        payload: &[u8],
    ) -> Completion {
        let Some(hook) = self.hook_in(&cx.heap) else {
            return Ok(());
        };
        let payload = cx.heap.create_buffer(payload);
        let Some(payload) = allocated(cx, payload)? else {
            return Ok(());
        };
        let event = match opcode {
            Opcode::Ping => SocketEvent::Ping,
            _ => SocketEvent::Pong,
        };
        let arguments = [
            JsLocal::int32(event as i32),
            this.as_value().as_value(),
            payload.as_value(),
        ];
        self.publish(this, cx, hook, &arguments)
    }

    /// It runs no script.
    pub(super) fn did_close_with_error(&self, close_code: i32, direction: Direction) {
        if self.hook().is_some() {
            let failure = SocketFailure::Io {
                close_code,
                direction,
            };
            self.queue(Step::PublishSocketFailure(failure));
        }
    }

    /// It runs no script.
    pub(super) fn did_fail_tls(&self, error: us_bun_verify_error_t) {
        if self.hook().is_some() {
            self.queue(Step::PublishSocketFailure(SocketFailure::Tls(error)));
        }
    }

    pub(super) fn publish_socket_failure<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        failure: SocketFailure,
    ) -> Completion {
        let Some(hook) = self.hook_in(&cx.heap) else {
            return Ok(());
        };
        let socket = this.as_value().as_value();
        match failure {
            SocketFailure::Io {
                close_code,
                direction,
            } => {
                let error = Bun__socketReadErrorFromCloseCode(cx.global(), close_code);
                let syscall: &[u8] = match direction {
                    Direction::Write => b"write",
                    Direction::Read => b"read",
                };
                let arguments = [
                    JsLocal::int32(SocketEvent::SocketError as i32),
                    socket,
                    JsLocal::new(&cx.heap, error),
                    cx.heap.create_latin1_string(syscall).as_value(),
                ];
                self.publish(this, cx, hook, &arguments)
            }
            SocketFailure::Tls(error) => {
                let error = verify_error_to_js(error, cx.global());
                let error = JsLocal::new(&cx.heap, error);
                let event = JsLocal::int32(SocketEvent::TlsError as i32);
                self.publish(this, cx, hook, &[event, socket, error])
            }
        }
    }
}
