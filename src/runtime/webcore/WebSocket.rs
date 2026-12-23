//! https://websockets.spec.whatwg.org/#the-websocket-interface
#![forbid(unsafe_code)]

use core::cell::{Cell, RefCell};
use core::net::SocketAddr;
use std::rc::{Rc, Weak};

use bun_core::String as BunString;
use bun_jsc::bindgen::{
    Callable, JsHeap, JsLocal, JsNewTarget, JsScope, JsStructure, JsWrapper, Result,
};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::webcore::event_target::Overrides;
use bun_jsc::webcore::{ActiveObject, EventName, EventTarget, OwnerContext};
use bun_jsc::{DOMExceptionCode, JSObject, JSString, JsRef, JsResult, WeakDomContext};
use bun_ptr::{CellExt as _, RefPtr};
use bun_url::HttpScheme;
use bun_websocket::frame::{MAX_CONTROL_PAYLOAD, Opcode, is_valid_close_code};

use crate::generated_bindgen::web_socket::{WebSocketBinaryType as BinaryType, js_WebSocket as js};

#[path = "websocket/websocket_client.rs"]
mod client;
#[path = "websocket/WebSocketDeflate.rs"]
mod deflate;
#[path = "websocket/diagnostics.rs"]
mod diagnostics;
#[path = "websocket/events.rs"]
mod events;
#[path = "websocket/for_ws.rs"]
pub(crate) mod for_ws;
#[path = "websocket/native.rs"]
mod native;
#[path = "websocket/options.rs"]
mod options;
#[path = "websocket/payload.rs"]
mod payload;
#[path = "websocket/WebSocketProxy.rs"]
mod proxy;
#[path = "websocket/WebSocketProxyTunnel.rs"]
mod proxy_tunnel;
#[path = "websocket/request.rs"]
mod request;
#[path = "websocket/tls.rs"]
mod tls;
#[path = "websocket/WebSocketUpgradeClient.rs"]
mod upgrade_client;

pub(crate) use client::Client;
pub(crate) use events::WebSocketTask;
pub(crate) use native::{NativeHandlers, NativeWebSocket};
pub(crate) use proxy_tunnel::IntoUpgradeClientRef;
pub(crate) use upgrade_client::HTTPClient as UpgradeClient;

use client::{ConnectedOptions, Deflate, Frame};
use diagnostics::{AcceptedHandshake, SentRequest};
use events::{Failure, Step};
use native::Native;
use options::Options;
use payload::{Accept, Payload};
use proxy_tunnel::UpgradeClientRef;
use request::{Request, Target};

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Connecting = 0,
    Open = 1,
    Closing = 2,
    Closed = 3,
}

/// What the bytes go through.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Route {
    Plain,
    Tls,
    /// The proxy's scheme says what socket it is, whatever that of the target is.
    ProxyPlain,
    ProxyTls,
    /// A stream of script, which is also what keeps the object.
    Stream,
}

bitflags::bitflags! {
    #[derive(Clone, Copy)]
    struct Flags: u8 {
        const PAUSED = 1 << 0;
        const UNREFED = 1 << 1;
        const DID_SEND_REQUEST = 1 << 2;
        const REJECTS_UNAUTHORIZED = 1 << 3;
        const PROXY_REJECTS_UNAUTHORIZED = 1 << 4;
        /// `requestTracer` has a value.
        const IS_TRACED = 1 << 5;
    }
}

#[derive(Clone, Default)]
pub(crate) enum Connection {
    #[default]
    None,
    Upgrading(UpgradeClientRef),
    Plain(RefPtr<Client<false>>),
    Tls(RefPtr<Client<true>>),
}

pub(crate) trait IntoConnection: bun_ptr::AnyRefCounted {
    fn into_connection(self: RefPtr<Self>) -> Connection;
}
impl IntoConnection for Client<false> {
    fn into_connection(self: RefPtr<Self>) -> Connection {
        Connection::Plain(self)
    }
}
impl IntoConnection for Client<true> {
    fn into_connection(self: RefPtr<Self>) -> Connection {
        Connection::Tls(self)
    }
}

/// `$body` has a ref of its own on the connected client. Without one, this is the default value.
macro_rules! with_client {
    ($socket:expr, $client:ident => $body:expr) => {
        match $socket.connection() {
            Connection::Plain($client) => $body,
            Connection::Tls($client) => $body,
            Connection::None | Connection::Upgrading(_) => Default::default(),
        }
    };
}
use with_client;

/// Who a client reports to, until either lets go.
#[derive(Default)]
struct Owner(Cell<Weak<WebSocket>>);

impl Owner {
    #[inline]
    fn get(&self) -> Option<Rc<WebSocket>> {
        self.0.with_taken(|it| it.upgrade())
    }

    fn take(&self) -> Option<Rc<WebSocket>> {
        self.0.take().upgrade()
    }

    fn is_set(&self) -> bool {
        self.0.with_taken(|it| it.strong_count() > 0)
    }

    fn set(&self, socket: &WebSocket) {
        self.0.set(Weak::clone(&socket.this));
    }

    fn clear(&self) {
        self.0.take();
    }
}

pub(crate) struct WebSocket {
    this: Weak<WebSocket>,
    context: OwnerContext,
    /// Strong while it can still have something to say.
    pub(crate) this_value: JsRef,
    state: Cell<State>,
    flags: Cell<Flags>,
    binary_type: Cell<BinaryType>,
    route: Route,
    options: ConnectedOptions,
    url_without_credentials: BunString,
    /// What was left when the connection closed, and what `send()` was given since.
    never_sent: Cell<u32>,
    queued_tasks: Cell<u32>,
    connection: RefCell<Connection>,
    sent_request: Cell<Option<Box<SentRequest>>>,
    accepted_handshake: Cell<Option<Box<AcceptedHandshake>>>,
    native: Native,
}

/// What the JS object holds.
pub(crate) struct WebSocketRef(Rc<WebSocket>);

impl core::ops::Deref for WebSocketRef {
    type Target = WebSocket;
    #[inline]
    fn deref(&self) -> &WebSocket {
        &self.0
    }
}

type Object<'a> = JsWrapper<'a, WebSocketRef>;

/// What the `ws` module has called in place of listeners.
#[derive(Clone, Copy)]
struct Handlers<'a> {
    owner: JsLocal<'a, JSObject>,
    table: JsLocal<'a, JSObject>,
}

enum CreatedBy<'a> {
    Constructor(JsStructure<'a, WebSocketRef>),
    Ws(Handlers<'a>),
}

fn saturating_add(sum: u32, more: usize) -> u32 {
    sum.saturating_add(u32::try_from(more).unwrap_or(u32::MAX))
}

impl WebSocket {
    fn new(
        context: &WeakDomContext,
        state: State,
        route: Route,
        flags: Flags,
        options: ConnectedOptions,
        url_without_credentials: BunString,
    ) -> Rc<Self> {
        context.create_active_object(|this, context| Self {
            this,
            context,
            this_value: JsRef::empty(),
            state: Cell::new(state),
            flags: Cell::new(flags),
            binary_type: Cell::new(BinaryType::NodeBuffer),
            route,
            options,
            url_without_credentials,
            never_sent: Cell::new(0),
            queued_tasks: Cell::new(0),
            connection: RefCell::default(),
            sent_request: Cell::default(),
            accepted_handshake: Cell::default(),
            native: Native::default(),
        })
    }

    /// For a context that has stopped its active objects.
    fn new_closed(context: &WeakDomContext) -> Rc<Self> {
        let (flags, options) = (Flags::empty(), ConnectedOptions::default());
        let url = BunString::EMPTY;
        Self::new(context, State::Closed, Route::Plain, flags, options, url)
    }

    fn new_for(context: &WeakDomContext, request: &Request, options: ConnectedOptions) -> Rc<Self> {
        let route = match (request.proxy.as_ref().map(|it| it.scheme), request.scheme) {
            (Some(HttpScheme::Https), _) => Route::ProxyTls,
            (Some(HttpScheme::Http), _) => Route::ProxyPlain,
            (None, HttpScheme::Https) => Route::Tls,
            (None, HttpScheme::Http) => Route::Plain,
        };
        let mut flags = Flags::empty();
        flags.set(Flags::REJECTS_UNAUTHORIZED, request.rejects_unauthorized);
        let for_proxy = request.proxy_rejects_unauthorized();
        flags.set(Flags::PROXY_REJECTS_UNAUTHORIZED, for_proxy);
        let url = request.url_without_credentials.clone();
        Self::new(context, State::Connecting, route, flags, options, url)
    }

    fn create_object<'a>(
        self: &Rc<Self>,
        cx: &mut JsScope<'a>,
        created_by: CreatedBy<'a>,
    ) -> Object<'a> {
        let target = EventTarget::new(WeakDomContext::clone(&self.context), &Overrides::NONE);
        let (heap, socket) = (&cx.heap, WebSocketRef(Rc::clone(self)));
        let (this, handlers) = match created_by {
            CreatedBy::Constructor(structure) => (structure.create(heap, (target, socket)), None),
            CreatedBy::Ws(handlers) => (js::create(heap, target, socket), Some(handlers)),
        };
        this.set_js_ref_weak();
        self.keep_object_if_needed();
        if let Some(handlers) = handlers {
            js::set_owner(this, heap, handlers.owner);
            js::set_handlers(this, heap, handlers.table);
        }
        // Without those of a `Bun.ModuleGraph`: it is the collection of the graph that closes this.
        let stores = bun_jsc::cpp::Bun__currentAsyncLocalStores(cx.global());
        if !stores.is_undefined() {
            js::set_async_context(this, &cx.heap, JsLocal::new(&cx.heap, stores));
        }
        this
    }

    fn open<'a>(
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
        created_by: CreatedBy<'a>,
        url: &BunString,
        options: Options<'a>,
        tracer: Option<JsLocal<'a, Callable>>,
    ) -> Result<'a, Object<'a>> {
        if context.has_stopped_active_objects() {
            return Ok(Self::new_closed(context).create_object(cx, created_by));
        }
        let proxy = options.proxy.map(|it| it.validate(cx)).transpose()?;
        let validates_protocols = !options.connected.ws_mode;
        let target = Target::new(url, &options.protocols, validates_protocols)
            .map_err(|refusal| cx.heap.syntax_error(format_args!("{refusal}")))?;
        let (mut request, url) = Request::new(target, options.tls, options.extensions);
        request.headers = options::validate_headers(cx, options.headers)?;
        if let Some(tracer) = tracer {
            diagnostics::publish_request(cx, tracer, &url, &mut request)?;
        }
        request.use_proxy(proxy);

        let href = cx.heap.create_string(url.href())?;
        let origin = cx.heap.create_string(url.protocol_host_and_port())?;
        let socket = Self::new_for(context, &request, options.connected);
        let this = socket.create_object(cx, created_by);
        let heap = &cx.heap;
        js::set_url(this, heap, href);
        js::set_origin(this, heap, origin);
        if let Some(callback) = options.check_server_identity {
            js::set_check_server_identity(this, heap, callback);
        }
        if let Some(callback) = options.proxy_check_server_identity {
            js::set_proxy_check_server_identity(this, heap, callback);
        }
        if let Some(tracer) = tracer {
            js::set_request_tracer(this, heap, tracer);
            socket.set(Flags::IS_TRACED, true);
        }
        socket.connect(request);
        Ok(this)
    }

    fn connect(&self, request: Request) {
        // Script of a `Bun.ModuleGraph` that was disposed opens no connection.
        if self.state.get() == State::Closed
            || (self.context.is_for_module_graph() && self.context.is_stopped())
        {
            return;
        }
        let Some(context) = self.context.id() else {
            return;
        };
        let client = match self.route {
            Route::Tls | Route::ProxyTls => UpgradeClient::<true>::connect(self, context, request)
                .map(UpgradeClient::upgrade_client_ref),
            _ => UpgradeClient::<false>::connect(self, context, request)
                .map(UpgradeClient::upgrade_client_ref),
        };
        match client {
            Ok(client) => drop(self.connection.replace(Connection::Upgrading(client))),
            Err(failure) => self.queue(Step::ConnectFailed(failure)),
        }
    }

    #[inline]
    fn has(&self, flag: Flags) -> bool {
        self.flags.get().contains(flag)
    }

    /// Returns what it was.
    fn set(&self, flag: Flags, value: bool) -> bool {
        let mut flags = self.flags.get();
        flags.set(flag, value);
        self.flags.replace(flags).contains(flag)
    }

    #[inline]
    fn connection(&self) -> Connection {
        self.connection.borrow().clone()
    }

    #[inline]
    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        JsLocal::new(heap, self.this_value.try_get()?).as_wrapper()
    }

    fn keep_object_if_needed(&self) {
        self.this_value.keep_object_if(|| {
            let is_busy = self.queued_tasks.get() > 0
                || (self.state.get() != State::Closed && self.route != Route::Stream);
            is_busy && !self.context.has_stopped_active_objects()
        });
    }

    /// The `ws` module made it.
    #[inline]
    fn is_ws_mode(&self) -> bool {
        self.options.ws_mode
    }

    /// The `ws` module goes on receiving up to the Close frame of the peer.
    #[inline]
    fn dispatches_frames(&self) -> bool {
        let state = self.state.get();
        state == State::Open || (state == State::Closing && self.is_ws_mode())
    }

    fn can_pause(&self) -> bool {
        self.state.get() == State::Connecting || self.dispatches_frames()
    }

    fn is_paused(&self) -> bool {
        self.has(Flags::PAUSED) && self.can_pause()
    }

    /// Whether reading has changed, or is going to once the socket opens.
    fn apply_pause(&self) -> bool {
        let is_paused = self.has(Flags::PAUSED);
        if let Connection::Upgrading(client) = self.connection() {
            client.set_paused(is_paused);
        }
        let did_apply = with_client!(self, client => Some(match is_paused {
            true => client.pause(),
            false => client.resume(),
        }));
        did_apply.unwrap_or_else(|| self.state.get() == State::Connecting)
    }

    fn set_ref(&self, keeps_alive: bool) {
        self.set(Flags::UNREFED, !keeps_alive);
        with_client!(self, client => client.set_ref(keeps_alive));
    }

    /// That of the proxy, if there is one.
    fn remote_address(&self) -> Option<SocketAddr> {
        with_client!(self, client => client.remote_address())
    }

    pub(crate) fn us_socket(&self) -> Option<*mut bun_uws::us_socket_t> {
        with_client!(self, client => client.us_socket())
    }

    fn send_frame<'a>(
        &self,
        cx: &mut JsScope<'a>,
        payload: &Payload<'a>,
        frame: Frame,
    ) -> Result<'a, ()> {
        let state = self.state.get();
        if state == State::Connecting {
            let code = DOMExceptionCode::InvalidStateError;
            return Err(cx.heap.dom_exception(code, format_args!("")));
        }
        let is_control = matches!(frame.opcode, Opcode::Ping | Opcode::Pong);
        if state != State::Open {
            if !is_control {
                let length = payload.byte_length(&cx.heap);
                self.never_sent.update(|sum| saturating_add(sum, length));
            }
            return Ok(());
        }
        if is_control
            && let length = payload.byte_length(&cx.heap)
            && length > MAX_CONTROL_PAYLOAD
        {
            return Err(cx.heap.range_error(format_args!(
                "The data size must not be greater than {MAX_CONTROL_PAYLOAD} bytes. Received {length} bytes."
            )));
        }
        let mut inline = [const { core::mem::MaybeUninit::uninit() }; _];
        with_client!(self, client => {
            let encoded = payload.read(&cx.heap, |it| client.encode(it, frame, &mut inline));
            client.write(encoded);
        });
        Ok(cx.heap.check_termination()?)
    }

    fn send_control_frame<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        opcode: Opcode,
        function: &str,
    ) -> Result<'a, ()> {
        let payload = match data.is_undefined_or_null() {
            true => Payload::Copied(Vec::new()),
            false => Payload::from_js(cx, data, function, Accept::FixedBuffers)?,
        };
        self.send_frame(cx, &payload, Frame::whole(opcode))
    }

    fn close(&self, code: Option<u16>, reason: &[u8]) {
        match self.state.get() {
            State::Closing | State::Closed => return,
            State::Connecting => return self.terminate(),
            State::Open => {}
        }
        // For 1005 the Close frame has no payload.
        let code = code.unwrap_or(if reason.is_empty() { 1005 } else { 1000 });
        let was_paused = self.is_paused();
        self.state.set(State::Closing);
        with_client!(self, client => client.close(code, reason));
        if was_paused && !self.is_paused() {
            self.queue(Step::DeliverInitialData);
        }
    }

    fn terminate(&self) {
        match self.state.get() {
            State::Closed => {}
            State::Connecting => {
                if let Connection::Upgrading(client) = self.connection.take() {
                    client.cancel();
                }
                let failure = Failure::Reason(client::ErrorCode::ClosedWhileConnecting);
                self.finish(0, 1006, BunString::EMPTY, false, Some(failure));
            }
            State::Open | State::Closing => {
                self.state.set(State::Closing);
                with_client!(self, client => client.cancel());
            }
        }
    }

    /// Without a closing handshake, and nobody is told.
    fn drop_connection(&self) {
        match self.connection.take() {
            Connection::None => {}
            Connection::Upgrading(client) => client.cancel(),
            Connection::Plain(client) => client.finalize(),
            Connection::Tls(client) => client.finalize(),
        }
    }
}

impl ActiveObject for WebSocket {
    fn stop(&self) {
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        if let Some(this) = self.object(heap) {
            js::clear_async_context(this);
            js::clear_request_tracer(this);
        }
        self.context_destroyed();
    }

    fn context_destroyed(&self) {
        self.state.set(State::Closed);
        self.set(Flags::IS_TRACED, false);
        self.drop_connection();
        self.this_value.downgrade();
        self.native.release_socket();
    }
}

impl Drop for WebSocket {
    fn drop(&mut self) {
        self.drop_connection();
    }
}

macro_rules! event_handlers {
    ($($getter:ident, $setter:ident: $name:ident;)+) => {$(
        pub(crate) fn $getter<'a>(
            &self,
            this: Object<'a>,
            heap: &JsHeap<'a>,
        ) -> Result<'a, JsLocal<'a>> {
            Ok(EventTarget::event_handler(this.base(), heap, EventName::$name))
        }

        pub(crate) fn $setter<'a>(
            &self,
            this: Object<'a>,
            heap: &JsHeap<'a>,
            value: JsLocal<'a>,
        ) -> Result<'a, ()> {
            EventTarget::set_event_handler(this.base(), heap, EventName::$name, value)
        }
    )+};
}

impl WebSocket {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, WebSocketRef>,
        url: &BunString,
        options: JsLocal<'a>,
    ) -> Result<'a, Object<'a>> {
        let context = WeakDomContext::current(&cx.heap);
        let options = Options::from_argument(cx, options)?;
        let created_by = CreatedBy::Constructor(new_target.structure(cx)?);
        let tracer = diagnostics::create_request_tracer(cx, &context)?;
        Self::open(cx, &context, created_by, url, options, tracer)
    }

    pub(crate) fn get_ready_state(&self) -> u16 {
        self.state.get() as u16
    }

    pub(crate) fn get_buffered_amount(&self) -> u32 {
        let queued = with_client!(self, client => client.buffered_amount());
        saturating_add(self.never_sent.get(), queued)
    }

    event_handlers! {
        get_onopen, set_onopen: Open;
        get_onmessage, set_onmessage: Message;
        get_onerror, set_onerror: Error;
        get_onclose, set_onclose: Close;
    }

    pub(crate) fn get_binary_type<'a>(&self, heap: &JsHeap<'a>) -> JsResult<JsLocal<'a, JSString>> {
        Ok(self.binary_type.get().to_js_string(heap).upcast())
    }

    pub(crate) fn set_binary_type<'a>(
        &self,
        heap: &JsHeap<'a>,
        value: JsLocal<'a, JSString>,
    ) -> Result<'a, ()> {
        let value = value.view(heap)?;
        if value.eq_ascii(b"blob") {
            self.binary_type.set(BinaryType::Blob);
        } else if value.eq_ascii(b"arraybuffer") {
            self.binary_type.set(BinaryType::ArrayBuffer);
        } else if value.eq_ascii(b"nodebuffer") {
            self.binary_type.set(BinaryType::NodeBuffer);
        }
        Ok(())
    }

    pub(crate) fn send<'a>(&self, cx: &mut JsScope<'a>, data: JsLocal<'a>) -> Result<'a, ()> {
        let payload = Payload::from_js(cx, data, "send", Accept::FixedBuffers)?;
        let opcode = match payload {
            Payload::Text(_) => Opcode::Text,
            _ => Opcode::Binary,
        };
        self.send_frame(cx, &payload, Frame::whole(opcode))
    }

    pub(crate) fn do_close<'a>(
        &self,
        cx: &mut JsScope<'a>,
        code: Option<u16>,
        reason: Option<BunString>,
    ) -> Result<'a, ()> {
        const MAX_REASON: usize = MAX_CONTROL_PAYLOAD - size_of::<u16>();
        // Those of an endpoint of RFC 6455, which are more than a browser lets script send.
        if let Some(code) = code.filter(|&it| !is_valid_close_code(it)) {
            return Err(cx.heap.dom_exception(
                DOMExceptionCode::InvalidAccessError,
                format_args!(
                    "The close code must be a valid WebSocket close code (1000-1014, excluding the reserved codes 1004-1006, or in the range of 3000 to 4999). Received {code}."
                ),
            ));
        }
        let reason = reason.unwrap_or(BunString::EMPTY);
        let length = reason.utf8_byte_length();
        if length > MAX_REASON {
            return Err(cx.heap.syntax_error(format_args!(
                "The close reason must not be greater than {MAX_REASON} UTF-8 bytes. Received {length} bytes."
            )));
        }
        self.close(code, &reason.to_utf8());
        Ok(cx.heap.check_termination()?)
    }

    pub(crate) fn ping<'a>(&self, cx: &mut JsScope<'a>, data: JsLocal<'a>) -> Result<'a, ()> {
        self.send_control_frame(cx, data, Opcode::Ping, "ping")
    }

    pub(crate) fn pong<'a>(&self, cx: &mut JsScope<'a>, data: JsLocal<'a>) -> Result<'a, ()> {
        self.send_control_frame(cx, data, Opcode::Pong, "pong")
    }

    pub(crate) fn do_terminate(&self, cx: &mut JsScope<'_>) -> JsResult<()> {
        self.terminate();
        cx.heap.check_termination()
    }

    /// Frames that have been read are still dispatched. Before the socket opens, it is remembered.
    pub(crate) fn pause(&self) -> bool {
        if !self.can_pause() {
            return false;
        }
        self.set(Flags::PAUSED, true);
        self.apply_pause()
    }

    pub(crate) fn resume(&self, cx: &mut JsScope<'_>) -> JsResult<bool> {
        if !self.can_pause() {
            return Ok(false);
        }
        let was_paused = self.set(Flags::PAUSED, false);
        let did_apply = self.apply_pause();
        if was_paused && self.dispatches_frames() {
            self.queue(Step::DeliverInitialData);
        }
        cx.heap.check_termination().map(|()| did_apply)
    }

    pub(crate) fn get_is_paused(&self) -> bool {
        self.is_paused()
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let of_connection = match &*self.connection.borrow() {
            Connection::None => 0,
            Connection::Upgrading(client) => client.memory_cost(),
            Connection::Plain(client) => client.memory_cost(),
            Connection::Tls(client) => client.memory_cost(),
        };
        size_of::<Self>() + of_connection
    }
}

impl Frame {
    fn whole(opcode: Opcode) -> Self {
        Self {
            opcode,
            fin: true,
            deflate: Deflate::IfLargeEnough,
        }
    }
}
