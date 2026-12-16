//! What src/js/thirdparty/ws.ts is built on.

use bun_core::String as BunString;
use bun_jsc::array_buffer::PinnedArrayBuffer;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope, Result};
use bun_jsc::fetch_headers::is_valid_header_value;
use bun_jsc::{ErrorCode, JSArrayBufferView, JSObject, JsResult, WeakDomContext};
use bun_url::whatwg::Parsed;
use bun_websocket::deflate::Params;
use bun_websocket::frame::Opcode;

use super::client::{Client, ConnectedOptions, Deflate, Frame, Role};
use super::options::Options;
use super::payload::{Accept, Payload};
use super::request::without_credentials;
use super::{
    Connection, CreatedBy, Flags, Handlers, Object, Route, State, WebSocket, WebSocketRef, js,
};
use crate::generated_bindgen::web_socket::{
    DeflateParams, WsAddressFamily, WsClientOptions, WsRemoteAddress, WsStreamOptions,
};

impl From<&DeflateParams> for Params {
    fn from(deflate: &DeflateParams) -> Self {
        Self {
            server_max_window_bits: deflate.server_max_window_bits as u8,
            client_max_window_bits: deflate.client_max_window_bits as u8,
            server_no_context_takeover: deflate.server_no_context_takeover.into(),
            client_no_context_takeover: deflate.client_no_context_takeover.into(),
        }
    }
}

fn connected_options(
    max_payload: Option<f64>,
    auto_pong: bool,
    skip_utf8_validation: bool,
    role: Role,
) -> ConnectedOptions {
    let default = ConnectedOptions::default().max_payload_length;
    let max_safe = bun_jsc::MAX_SAFE_INTEGER as usize;
    ConnectedOptions {
        max_payload_length: max_payload.map_or(default, |it| (it as usize).min(max_safe)),
        auto_pong,
        ws_mode: true,
        skip_utf8_validation,
        role,
    }
}

pub(crate) fn create_web_socket<'a>(
    cx: &mut JsScope<'a>,
    url: &BunString,
    object: JsLocal<'a, JSObject>,
    owner: JsLocal<'a, JSObject>,
    table: JsLocal<'a, JSObject>,
) -> Result<'a, Object<'a>> {
    let context = WeakDomContext::current(&cx.heap);
    let mut options = Options::from_object(cx, object)?;
    let ws = WsClientOptions::from_js(cx.global(), object.to_js())?;
    if (ws.extensions.as_ref()).is_some_and(|it| !is_valid_header_value(it.to_encoded_slice())) {
        return Err(cx.heap.error_with_code(
            ErrorCode::INVALID_CHAR,
            format_args!("Invalid character in header content [\"Sec-WebSocket-Extensions\"]"),
        ));
    }
    options.connected = connected_options(
        ws.max_payload,
        ws.auto_pong,
        ws.skip_utf8_validation,
        Role::Client,
    );
    options.extensions = ws.extensions;
    let created_by = CreatedBy::Ws(Handlers { owner, table });
    WebSocket::open(cx, &context, created_by, url, options, None)
}

pub(crate) fn create_web_socket_over_stream<'a>(
    cx: &mut JsScope<'a>,
    options: &WsStreamOptions<'a>,
    owner: JsLocal<'a, JSObject>,
    table: JsLocal<'a, JSObject>,
) -> Result<'a, Object<'a>> {
    let context = WeakDomContext::current(&cx.heap);
    let created_by = CreatedBy::Ws(Handlers { owner, table });
    if context.has_stopped_active_objects() {
        return Ok(WebSocket::new_closed(&context).create_object(cx, created_by));
    }
    let (href, shown) = match Parsed::from_string(&options.url) {
        Some(url) => (url.href(), without_credentials(&url)),
        None => (options.url.clone(), options.url.clone()),
    };
    let href = cx.heap.create_string(href)?;
    let connected = connected_options(
        options.max_payload,
        options.auto_pong,
        options.skip_utf8_validation,
        if options.is_server {
            Role::Server
        } else {
            Role::Client
        },
    );
    let (state, flags) = (State::Open, Flags::empty());
    let socket = WebSocket::new(&context, state, Route::Stream, flags, connected, shown);
    let client = Client::init_over_stream(&socket, options.deflate.as_ref().map(Params::from));
    socket.connection.replace(Connection::Plain(client));
    let this = socket.create_object(cx, created_by);
    js::set_url(this, &cx.heap, href);
    if let Some(protocol) = options.protocol {
        js::set_protocol(this, &cx.heap, protocol);
    }
    if let Some(extensions) = options.extensions {
        js::set_extensions(this, &cx.heap, extensions);
    }
    Ok(this)
}

pub(crate) fn send_frame<'a>(
    cx: &mut JsScope<'a>,
    socket: &WebSocketRef,
    data: JsLocal<'a>,
    opcode: u8,
    fin: bool,
    compress: bool,
) -> Result<'a, bool> {
    let Some(opcode) = Opcode::from_raw(opcode) else {
        return Err((cx
            .global()
            .throw_invalid_arguments(format_args!("Invalid opcode")))
        .into());
    };
    let payload = Payload::from_js(cx, data, "send", Accept::AnyBuffer)?;
    if socket.state.get() != State::Open {
        return Ok(false);
    }
    let frame = Frame {
        opcode,
        fin,
        deflate: match compress {
            true => Deflate::Always,
            false => Deflate::Never,
        },
    };
    socket.send_frame(cx, &payload, frame).map(|()| true)
}

pub(crate) fn set_ref(socket: &WebSocketRef, keeps_alive: bool) {
    socket.set_ref(keeps_alive);
}

pub(crate) fn detach(socket: Object<'_>) {
    js::clear_owner(socket);
    js::clear_handlers(socket);
}

pub(crate) fn remote_address(socket: &WebSocketRef) -> Option<WsRemoteAddress> {
    socket.remote_address().map(|it| WsRemoteAddress {
        address: BunString::create_format(format_args!("{}", it.ip())),
        family: match it.is_ipv6() {
            true => WsAddressFamily::IPv6,
            false => WsAddressFamily::IPv4,
        },
        port: it.port(),
    })
}

fn stream_client(socket: &WebSocket) -> Option<bun_ptr::RefPtr<Client<false>>> {
    match socket.connection() {
        Connection::Plain(client) if socket.route == Route::Stream => Some(client),
        _ => None,
    }
}

fn is_fixed(view: JsLocal<'_, JSArrayBufferView>) -> bool {
    !view.is_shared() && !view.is_resizable()
}

pub(crate) fn feed<'a>(
    cx: &mut JsScope<'a>,
    socket: &WebSocketRef,
    chunk: JsLocal<'a>,
) -> Result<'a, ()> {
    let Some(view) = chunk.downcast().filter(|&it| is_fixed(it)) else {
        return Err(cx.heap.type_error(format_args!("Expected a Uint8Array")));
    };
    // Handlers run while it is being parsed. Only a view that has its buffer can be pinned.
    view.buffer(cx)?;
    let global = cx.global();
    let pinned = PinnedArrayBuffer::pin(global, view.to_js())
        .and_then(|mut it| it.copy_for_call_if_freeable_while_pinned().then_some(it));
    let pinned = pinned.ok_or(bun_alloc::AllocError)?;
    if let Some(client) = stream_client(socket) {
        client.feed(pinned.slice());
    }
    Ok(cx.heap.check_termination()?)
}

pub(crate) fn stream_closed(cx: &mut JsScope<'_>, socket: &WebSocketRef) -> JsResult<()> {
    if let Some(client) = stream_client(socket) {
        client.stream_closed();
    }
    JsHeap::check_termination(&cx.heap)
}
