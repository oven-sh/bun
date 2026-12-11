//! The WebSockets of a server.

use core::cell::{Cell, OnceCell, RefCell};
use core::ffi::{c_int, c_void};
use core::marker::{PhantomData, PhantomPinned};
use core::mem::MaybeUninit;
use core::pin::Pin;
use core::ptr;
use std::borrow::Cow;
use std::rc::Rc;

use bun_core::strings;
use bun_ptr::BackRef;
use bun_websocket::deflate::{Compressor, Decompressor, InflateError, Params};
use bun_websocket::frame::{
    AUTO_PONG_BACKPRESSURE_LIMIT, Flags, MAX_CONTROL_PAYLOAD, WebsocketHeader, write_unmasked_head,
};
use bun_websocket::handshake;
use bun_websocket::reader::{Failure, Message, Reader, parse_close};
use bun_websocket::topics::{self, SubscriberId, Topics};

use crate::response::{Http1Response, Response};
use crate::socket_group::VTable;
use crate::stream_web_socket::StreamWebSocket;
use crate::us_socket::c::us_socket_adopt;
use crate::{
    CloseCode, Loop, Opcode, Request, SendStatus, SocketGroup, SocketKind, UsIoVec, us_socket_t,
};

pub const SHARED_COMPRESSOR: i32 = 1;
pub const SHARED_DECOMPRESSOR: i32 = 1 << 8;
pub const DEDICATED_COMPRESSOR_3KB: i32 = 9 << 4 | 1;
const COMPRESSOR_MASK: i32 = 0x00ff;

/// `LoopData::CORK_COPY_MAX`
const LONG_MESSAGE_LEN: usize = 16 * 1024;
pub(crate) const TIMEOUT_REASON: &[u8] = b"WebSocket timed out from inactivity";

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct WebSocketBehavior {
    /// The low byte is the compressor's window bits and memory level, the next one the decompressor's window bits.
    pub compression: i32,
    pub max_payload_length: u32,
    pub idle_timeout: u16,
    pub max_backpressure: u32,
    pub close_on_backpressure_limit: bool,
    pub send_pings_automatically: bool,
    pub auto_pong: bool,
    pub skip_utf8_validation: bool,
    /// `end()` only sends the Close frame, and a protocol error is reported as `ws.ts` reads it.
    pub is_ws_package: bool,
}

impl Default for WebSocketBehavior {
    fn default() -> Self {
        Self {
            compression: 0,
            max_payload_length: u32::MAX,
            idle_timeout: 120,
            max_backpressure: 1024 * 1024,
            close_on_backpressure_limit: false,
            send_pings_automatically: true,
            auto_pong: true,
            skip_utf8_validation: false,
            is_ws_package: false,
        }
    }
}

impl WebSocketBehavior {
    /// Node has no equivalent of the other limits, and `ws.ts` runs its own close timer.
    pub fn for_ws_package(
        max_payload_length: u32,
        auto_pong: bool,
        skip_utf8_validation: bool,
        compression: bool,
    ) -> Self {
        Self {
            compression: if compression {
                SHARED_COMPRESSOR | SHARED_DECOMPRESSOR
            } else {
                0
            },
            max_payload_length: if max_payload_length == 0 {
                u32::MAX
            } else {
                max_payload_length
            },
            idle_timeout: 0,
            max_backpressure: 0,
            close_on_backpressure_limit: false,
            send_pings_automatically: false,
            auto_pong,
            skip_utf8_validation,
            is_ws_package: true,
        }
    }

    fn timeouts(&self) -> Timeouts {
        let answer = match self.idle_timeout {
            _ if self.is_ws_package => 0,
            ..16 => 4,
            16..32 => 8,
            32.. => 16,
        };
        let pings = self.idle_timeout != 0 && self.send_pings_automatically;
        Timeouts {
            idle: (self.idle_timeout).saturating_sub(if pings { answer } else { 0 }),
            answer,
        }
    }
}

/// In seconds.
#[derive(Clone, Copy, Default)]
pub(crate) struct Timeouts {
    pub(crate) idle: u16,
    /// To a Ping, or to the end of the connection.
    pub(crate) answer: u16,
}

/// User-data type stored on a WebSocket.
pub trait WebSocketHandler: Sized + 'static {
    fn on_event(this: UserData<'_, Self>, ws: &AnyWebSocket<'_>, event: Event<'_>);
}

/// The `user_data` pointer passed to the upgrade, borrowed for the duration of one event.
pub struct UserData<'a, T>(*mut T, PhantomData<&'a T>);

impl<T> UserData<'_, T> {
    /// Returns the raw pointer, for a handler that mutates or frees the `T`.
    pub fn into_ptr(self) -> *mut T {
        self.0
    }
}

impl<T> core::ops::Deref for UserData<'_, T> {
    type Target = T;
    fn deref(&self) -> &T {
        // SAFETY: only `emit` constructs a `UserData`, and its `T` is live by the contract of `upgrade` and `adopt`.
        unsafe { &*self.0 }
    }
}
pub(crate) fn prepare_upgrade(req: &Request) -> bool {
    if req.header(b"sec-websocket-key").unwrap_or_default().len() != 24 {
        req.set_yield(true);
        return false;
    }
    if handshake::has_broken_compression(req.header(b"user-agent").unwrap_or_default()) {
        req.parsed().clear_field(b"sec-websocket-extensions");
    }
    true
}

#[derive(Clone, Copy)]
pub enum Event<'a> {
    Open,
    Message(&'a [u8], Opcode),
    Drain,
    Ping(&'a [u8]),
    Pong(&'a [u8]),
    Close(i32, &'a [u8]),
}

/// `user_data` is what the upgrade of `ws` was given.
fn emit<T: WebSocketHandler>(user_data: *mut c_void, ws: &AnyWebSocket<'_>, event: Event<'_>) {
    T::on_event(UserData(user_data.cast(), PhantomData), ws, event)
}

/// What an app has for its WebSockets.
pub struct WebSockets {
    /// An upgrade in flight points to one, so none goes before the app.
    contexts: RefCell<Vec<Rc<WebSocketUpgradeContext>>>,
    topics: RefCell<Topics<AnyWebSocket<'static>>>,
    /// The ones over a stream, which no socket group lists.
    pub(crate) streams: RefCell<Vec<AnyWebSocket<'static>>>,
    shared: OnceCell<&'static SharedDeflate>,
    /// Pinned because the loop, the app and the contexts store pointers to this struct.
    _pin: PhantomPinned,
}

impl Drop for WebSockets {
    fn drop(&mut self) {
        if !self.contexts.get_mut().is_empty() {
            c::uws_loop_remove_tick_handler(ptr::from_mut(self).cast());
        }
    }
}

impl WebSockets {
    pub(crate) fn new() -> Pin<Box<Self>> {
        Box::pin(Self {
            contexts: RefCell::default(),
            topics: RefCell::default(),
            streams: RefCell::default(),
            shared: OnceCell::new(),
            _pin: PhantomPinned,
        })
    }

    /// The one with that key or, without a key, that behavior. It keeps the `T` of the first call.
    pub fn context<T: WebSocketHandler>(
        &self,
        key: *const c_void,
        behavior: WebSocketBehavior,
    ) -> BackRef<WebSocketUpgradeContext> {
        self.find_or_add_context(key, behavior, emit::<T>)
    }

    fn find_or_add_context(
        &self,
        key: *const c_void,
        behavior: WebSocketBehavior,
        emit: fn(*mut c_void, &AnyWebSocket<'_>, Event<'_>),
    ) -> BackRef<WebSocketUpgradeContext> {
        extern "C" fn drain(this: *const c_void) {
            // SAFETY: `WebSockets` is pinned, and its `drop` removes this tick handler.
            let this = unsafe { &*this.cast::<WebSockets>() };
            this.topics.borrow_mut().drain_all();
        }

        let mut contexts = self.contexts.borrow_mut();
        if contexts.is_empty() {
            c::uws_loop_add_tick_handler(ptr::from_ref(self).cast(), drain);
        }
        let index = contexts.iter().position(|context| {
            context.key == key && (!key.is_null() || context.behavior.get() == behavior)
        });
        let index = index.unwrap_or_else(|| {
            let context = Rc::new(WebSocketUpgradeContext {
                group: SocketGroup::default(),
                key,
                emit,
                behavior: Cell::new(behavior),
                timeouts: Cell::default(),
                app: BackRef::new(self),
            });
            let owner = Rc::as_ptr(&context).cast_mut().cast();
            // SAFETY: `VTable<SocketWebSocket>` and `VTable` differ only in the pointee types of `unsafe fn` parameters.
            let vtable = unsafe { &*ptr::from_ref(&VTABLE).cast() };
            // SAFETY: `contexts` keeps `context` alive for as long as the app has sockets. Only an upgrade adds
            // sockets to the group, so the handlers only receive `SocketWebSocket`s.
            unsafe { context.group.init(Loop::get(), Some(vtable), owner) };
            contexts.push(context);
            contexts.len() - 1
        });
        let context = &*contexts[index];
        context.behavior.set(behavior);
        context.timeouts.set(behavior.timeouts());
        if behavior.compression != 0 {
            // Not when the first message arrives, which may be with no memory left.
            self.shared();
        }
        BackRef::new(context)
    }

    fn shared(&self) -> &SharedDeflate {
        // SAFETY: the loop owns it, and outlives its sockets.
        (self.shared).get_or_init(|| unsafe { &*c::uws_loop_shared_deflate().cast() })
    }

    pub fn num_subscribers(&self, topic: &[u8]) -> u32 {
        let topics = self.topics.borrow();
        topics
            .find(topic)
            .map_or(0, |topic| topics.subscribers(topic).len() as u32)
    }

    /// The worst status among the receivers.
    pub fn publish(
        &self,
        topic: &[u8],
        message: &[u8],
        opcode: Opcode,
        compress: bool,
    ) -> SendStatus {
        self.publish_from(None, topic, message, opcode, compress)
    }

    fn publish_from(
        &self,
        sender: Option<SubscriberId>,
        topic: &[u8],
        message: &[u8],
        opcode: Opcode,
        compress: bool,
    ) -> SendStatus {
        let mut topics = self.topics.borrow_mut();
        let Some(topic) = topics.find(topic) else {
            return SendStatus::Dropped;
        };
        if message.len() < LONG_MESSAGE_LEN {
            if !topics.publish(topic, sender, message, opcode, compress) {
                return SendStatus::Dropped;
            }
            return (topics.subscribers(topic).iter())
                .filter(|&&subscriber| Some(subscriber) != sender)
                .map(|&subscriber| topics.receiver(subscriber))
                .filter(|ws| ws.get_buffered_amount() != 0)
                .fold(SendStatus::Success, |worst, ws| worst.max(ws.send_status()));
        }
        let mut worst = None;
        for index in (0..topics.subscribers(topic).len()).rev() {
            let subscriber = topics.subscribers(topic)[index];
            if Some(subscriber) == sender {
                continue;
            }
            let ws = topics.receiver(subscriber);
            worst = worst.max(Some(if ws.drops_message() {
                SendStatus::Dropped
            } else {
                topics.drain(subscriber);
                ws.write_message(message, opcode, compress, true)
            }));
        }
        worst.unwrap_or(SendStatus::Dropped)
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__WebSockets__close(this: &WebSockets, thread_ends: c_int) {
    // A close handler can close the others, and one over a stream is then gone.
    let streams = this.streams.borrow().clone();
    for ws in streams {
        if this.streams.borrow().contains(&ws) {
            ws.end(1001, b"Server closed");
        }
    }
    for index in 0.. {
        let Some(context) = this.contexts.borrow().get(index).cloned() else {
            break;
        };
        // A close handler can close the others.
        let mut sockets = Vec::new();
        let mut socket = context.group.head_sockets.get();
        while !socket.is_null() {
            // SAFETY: only an upgrade adds sockets to the group, and a closed socket is freed when the tick ends.
            let ws = unsafe { SocketWebSocket::from_us_socket(socket) };
            sockets.push(ws);
            socket = c::uws_socket_next(ws.socket());
        }
        for ws in sockets {
            if !ws.socket().is_closed() {
                ws.end(1001, b"Server closed");
            }
        }
        if thread_ends == 0 {
            context.group.close_all();
        } else {
            context.group.close_all_as_thread_ends();
        }
    }
}

/// The sockets that have the same handler and behavior.
pub struct WebSocketUpgradeContext {
    group: SocketGroup,
    key: *const c_void,
    emit: fn(*mut c_void, &AnyWebSocket<'_>, Event<'_>),
    pub(crate) behavior: Cell<WebSocketBehavior>,
    pub(crate) timeouts: Cell<Timeouts>,
    pub(crate) app: BackRef<WebSockets>,
}

impl WebSocketUpgradeContext {
    /// The parameters to use and the `Sec-WebSocket-Extensions` to answer with, if the client offered what this context compresses with.
    pub(crate) fn negotiate_compression(&self, offer: &[u8]) -> Option<(Params, Vec<u8>)> {
        let compression = self.behavior.get().compression;
        if compression == 0 {
            return None;
        }
        handshake::negotiate_compression(
            offer,
            ((compression & COMPRESSOR_MASK) >> 4) as u8,
            match compression & !COMPRESSOR_MASK {
                SHARED_DECOMPRESSOR => 0,
                dedicated => (dedicated >> 8) as u8,
            },
        )
    }
}

impl<const SSL: bool> Response<SSL> {
    /// Returns `false` if the socket can't be upgraded (see `can_upgrade`). The caller then still owns `data`.
    /// SAFETY: `ctx` and `data` are as `self` and `user_data` of `WebSocketUpgradeContext::adopt`. No method is called
    /// on the response once it is upgraded.
    pub unsafe fn upgrade(
        &self,
        data: *mut c_void,
        sec_web_socket_key: &[u8],
        sec_web_socket_protocol: &[u8],
        sec_web_socket_extensions: &[u8],
        ctx: &WebSocketUpgradeContext,
    ) -> bool {
        if !self.can_upgrade() {
            return false;
        }
        // The 101 and what the open handler sends go out in one write.
        // SAFETY: the socket is open, as `can_upgrade` checked above.
        unsafe { c::uws_socket_cork(self.socket()) };

        let mut key = [0; 24];
        let key_len = sec_web_socket_key.len().min(key.len());
        key[..key_len].copy_from_slice(&sec_web_socket_key[..key_len]);
        self.write_status(b"101 Switching Protocols");
        self.write_header(b"Upgrade", b"websocket");
        self.write_header(b"Connection", b"Upgrade");
        self.write_header(
            b"Sec-WebSocket-Accept",
            &handshake::compute_accept_value(&key),
        );
        if !sec_web_socket_protocol.is_empty() {
            let first = strings::split_once_char(sec_web_socket_protocol, b',');
            self.write_header(
                b"Sec-WebSocket-Protocol",
                first.map_or(sec_web_socket_protocol, |(first, _)| first),
            );
        }

        let mut deflate_params = None;
        if let Some((params, response)) = ctx.negotiate_compression(sec_web_socket_extensions) {
            self.write_header(b"Sec-WebSocket-Extensions", &response);
            deflate_params = Some(params);
        }
        c::uws_res_end_upgrade_headers(&self.as_http1());
        // TLS refused the 101. The next writable event closes the connection.
        if !self.can_upgrade() {
            return false;
        }

        let socket = self.socket();
        let mut len = 0;
        let parked = c::uws_res_parked_bytes(&self.as_http1(), &mut len);
        // SAFETY: an open HTTP socket, which holds those bytes until it vacates the room for the state. `ctx` and
        // `data` are the fn contract.
        let (ws, early_frames) = unsafe {
            let early_frames = Box::from(bun_core::ffi::slice(parked, len));
            c::uws_res_destroy_for_upgrade(SSL.into(), socket);
            let ws = ctx.take_socket(socket, SSL, data, deflate_params);
            (ws, early_frames)
        };
        // Every reason for a pause belonged to the HTTP connection.
        ws.socket().resume();
        ws.state().early_frames.set(early_frames);
        ws.cork_always(|| ws.emit(Event::Open));
        if len != 0 && !ws.has_stopped_reading() {
            ws.socket().request_writable();
        }
        true
    }
}

impl WebSocketUpgradeContext {
    /// For a caller that negotiates by itself: `handshake` is the complete response head.
    /// SAFETY: `socket` is neither closed nor shut down, an app accepted it, and its ext holds only a new
    /// `UpgradedSocketData`. `self` was created for the pointee type of `user_data`. The pointee is live until `Close`,
    /// and while any `UserData` for it is dereferenced, because `Close` can be nested in another event.
    pub unsafe fn adopt(
        &self,
        socket: &us_socket_t,
        ssl: bool,
        user_data: *mut c_void,
        deflate_params: Option<Params>,
        handshake: &[u8],
    ) {
        // SAFETY: forwarded.
        let ws = unsafe { self.take_socket(socket, ssl, user_data, deflate_params) };
        ws.cork_always(|| {
            ws.write(handshake);
            ws.emit(Event::Open);
        });
    }

    /// # Safety
    /// See `adopt`.
    unsafe fn take_socket<'a>(
        &self,
        socket: &'a us_socket_t,
        ssl: bool,
        user_data: *mut c_void,
        deflate_params: Option<Params>,
    ) -> &'a SocketWebSocket {
        let state = State::new(user_data, deflate_params, self.behavior.get().compression);
        let group = self.group.initialized().unwrap();
        let kind = if ssl {
            SocketKind::UwsWsTls
        } else {
            SocketKind::UwsWs
        };
        // SAFETY: the block of an HTTP socket has room for the state, and stays in place. The result borrows `socket`.
        let ws = unsafe {
            state_ptr(socket).write(state);
            let adopted = us_socket_adopt(socket, group, kind as u8, -1, -1);
            assert!(!adopted.is_null());
            SocketWebSocket::from_us_socket(socket.as_mut_ptr())
        };
        // Until the socket is closed, which can be long after the close event.
        #[cfg(windows)]
        Loop::get().ref_();
        ws.set_timeout(self.timeouts.get().idle);
        ws
    }
}

/// For all the servers of a loop.
struct SharedDeflate {
    compressor: RefCell<Compressor>,
    decompressor: RefCell<Decompressor>,
    compressed: RefCell<Vec<u8>>,
    decompressed: Cell<Vec<u8>>,
}

#[unsafe(no_mangle)]
extern "C" fn Bun__SharedDeflate__create() -> Box<SharedDeflate> {
    Box::new(SharedDeflate {
        compressor: RefCell::new(Compressor::shared()),
        decompressor: RefCell::new(Decompressor::shared()),
        compressed: RefCell::default(),
        decompressed: Cell::default(),
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__SharedDeflate__destroy(_: Box<SharedDeflate>) {}

/// What a WebSocket has on any transport. One of a socket is behind `UpgradedSocketData` (HttpResponse.h) and never dropped: `on_closed` empties it, under calls that still read it.
pub(crate) struct State {
    user_data: *mut c_void,
    reader: RefCell<Reader>,
    compressor: RefCell<Option<Compressor>>,
    decompressor: RefCell<Option<Decompressor>>,
    subscriber: Cell<Option<SubscriberId>>,
    is_shutting_down: Cell<bool>,
    /// A socket of the `ws` package reads on until the peer's Close frame.
    is_close_frame_sent: Cell<bool>,
    has_timed_out: Cell<bool>,
    /// A send reported backpressure, and no drain event has seen an empty buffer since.
    pub(crate) needs_drain_event: Cell<bool>,
    /// From a client that didn't wait for the answer to its handshake (RFC 6455 4.1). They are read when `upgrade()` has returned: by the next event of a socket, and for a stream when the loop has run its handlers.
    pub(crate) early_frames: Cell<Box<[u8]>>,
}

impl State {
    pub(crate) fn new(
        user_data: *mut c_void,
        deflate_params: Option<Params>,
        compression: i32,
    ) -> Self {
        let is_smallest = compression & COMPRESSOR_MASK == DEDICATED_COMPRESSOR_3KB;
        Self {
            user_data,
            reader: RefCell::new(Reader::new(deflate_params.is_some())),
            compressor: RefCell::new(
                deflate_params.and_then(|params| Compressor::dedicated(params, is_smallest)),
            ),
            decompressor: RefCell::new(deflate_params.and_then(Decompressor::dedicated)),
            subscriber: Cell::new(None),
            is_shutting_down: Cell::new(false),
            is_close_frame_sent: Cell::new(false),
            has_timed_out: Cell::new(false),
            needs_drain_event: Cell::new(false),
            early_frames: Cell::default(),
        }
    }

    pub(crate) fn is_shutting_down(&self) -> bool {
        self.is_shutting_down.get()
    }
}

const STATE_OFFSET: usize = 56;
const _: () = assert!(size_of::<State>() <= 144 && align_of::<State>() <= 8);

/// A WebSocket of a server: a connection of its own, or one stream of a connection that carries many.
#[derive(Clone, Copy)]
pub enum AnyWebSocket<'a> {
    Socket(&'a SocketWebSocket),
    H2(StreamWebSocket<crate::h2::Response>),
    H3(StreamWebSocket<crate::h3::Response>),
}

impl<'a> From<&'a SocketWebSocket> for AnyWebSocket<'a> {
    fn from(ws: &'a SocketWebSocket) -> Self {
        Self::Socket(ws)
    }
}

impl PartialEq for AnyWebSocket<'_> {
    fn eq(&self, other: &Self) -> bool {
        self.to_tagged_ptr() == other.to_tagged_ptr()
    }
}

/// Keeps `f` out of its caller, and off the path that the caller is laid out for. With the code of every transport
/// in it, a caller is too large to be inlined itself, which a socket pays for on every message.
#[cold]
#[inline(never)]
fn outlined<R>(f: impl FnOnce() -> R) -> R {
    f()
}

/// `$body` for the WebSocket of any transport. What it runs may be the last use of one over a stream.
macro_rules! each_transport {
    ($self:expr, $ws:ident => $body:expr) => {
        match $self {
            AnyWebSocket::Socket($ws) => $body,
            AnyWebSocket::H2($ws) => outlined(move || {
                let _pin = $ws.pin();
                $body
            }),
            AnyWebSocket::H3($ws) => outlined(move || {
                let _pin = $ws.pin();
                $body
            }),
        }
    };
}

impl<'a> AnyWebSocket<'a> {
    /// Every variant points to something that is aligned to more.
    const TAG_MASK: usize = 0b11;
    const H2_TAG: usize = 1;
    const H3_TAG: usize = 2;

    /// One word for [`Self::from_tagged_ptr`].
    pub fn to_tagged_ptr(&self) -> *mut c_void {
        match self {
            Self::Socket(ws) => ws.us_socket().cast(),
            Self::H2(ws) => ws.as_ptr().map_addr(|addr| addr | Self::H2_TAG),
            Self::H3(ws) => ws.as_ptr().map_addr(|addr| addr | Self::H3_TAG),
        }
    }

    /// SAFETY: `ptr` is from [`Self::to_tagged_ptr`]. No method is called on the result after uSockets has freed the
    /// socket, or after the close handler of a stream has returned.
    pub unsafe fn from_tagged_ptr(ptr: *mut c_void) -> Self {
        let untagged = ptr.map_addr(|addr| addr & !Self::TAG_MASK);
        match ptr.addr() & Self::TAG_MASK {
            // SAFETY: fn contract.
            0 => Self::Socket(unsafe { SocketWebSocket::from_us_socket(untagged.cast()) }),
            // SAFETY: `to_tagged_ptr` took it from one of that transport.
            Self::H2_TAG => Self::H2(unsafe { StreamWebSocket::from_ptr(untagged) }),
            // SAFETY: as above.
            _ => Self::H3(unsafe { StreamWebSocket::from_ptr(untagged) }),
        }
    }

    /// SAFETY: `socket` has been upgraded, and no method is called on the result after uSockets has freed `socket`.
    pub unsafe fn from_us_socket(socket: *mut us_socket_t) -> Self {
        // SAFETY: fn contract.
        Self::Socket(unsafe { SocketWebSocket::from_us_socket(socket) })
    }

    /// SAFETY: as `from_tagged_ptr`, for as long as the result is kept.
    pub(crate) unsafe fn detach(&self) -> AnyWebSocket<'static> {
        // SAFETY: only the lifetime differs.
        unsafe { core::mem::transmute::<AnyWebSocket<'a>, AnyWebSocket<'static>>(*self) }
    }

    /// Of one that is the whole of its connection.
    pub fn us_socket(&self) -> Option<*mut us_socket_t> {
        match self {
            Self::Socket(ws) => Some(ws.us_socket()),
            Self::H2(_) | Self::H3(_) => None,
        }
    }

    pub fn memory_cost(&self) -> usize {
        each_transport!(*self, ws => ws.memory_cost())
    }

    pub fn get_buffered_amount(&self) -> usize {
        each_transport!(*self, ws => ws.get_buffered_amount())
    }

    pub fn get_remote_address<'b>(&self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        each_transport!(*self, ws => ws.get_remote_address(buf))
    }

    /// Run `f` while what it sends is held back, to go out at once.
    pub fn cork<R>(&self, f: impl FnOnce() -> R) -> R {
        each_transport!(*self, ws => ws.cork(f))
    }

    /// Stops reading and suspends the idle timeout. A stream still delivers what its peer may send without being asked to.
    pub fn pause(&self) {
        each_transport!(*self, ws => ws.pause())
    }

    pub fn resume(&self) {
        each_transport!(*self, ws => ws.resume())
    }

    pub fn is_paused(&self) -> bool {
        each_transport!(*self, ws => ws.is_paused())
    }

    pub fn send(&self, message: &[u8], opcode: Opcode, compress: bool, fin: bool) -> SendStatus {
        each_transport!(*self, ws => ws.send(message, opcode, compress, fin))
    }

    /// Without a closing handshake.
    pub fn close(&self) {
        each_transport!(*self, ws => ws.close())
    }

    pub fn end(&self, code: i32, message: &[u8]) {
        each_transport!(*self, ws => ws.end(code, message))
    }

    /// Closes the connection with 1011 after failing to allocate a copy of an incoming message. It must not allocate either.
    pub fn fail_out_of_memory(&self) {
        each_transport!(*self, ws => ws.fail_out_of_memory())
    }

    pub fn subscribe(&self, topic: &[u8]) -> bool {
        each_transport!(*self, ws => ws.subscribe(topic))
    }

    pub fn unsubscribe(&self, topic: &[u8]) -> bool {
        each_transport!(*self, ws => ws.unsubscribe(topic))
    }

    pub fn is_subscribed(&self, topic: &[u8]) -> bool {
        each_transport!(*self, ws => ws.is_subscribed(topic))
    }

    /// `f` must leave the subscriptions of the app as they are.
    pub fn subscriptions<R>(
        &self,
        f: impl FnOnce(&mut dyn ExactSizeIterator<Item = &[u8]>) -> R,
    ) -> R {
        each_transport!(*self, ws => ws.subscriptions(f))
    }

    /// To all but this one.
    pub fn publish(
        &self,
        topic: &[u8],
        message: &[u8],
        opcode: Opcode,
        compress: bool,
    ) -> SendStatus {
        each_transport!(*self, ws => ws.publish(topic, message, opcode, compress))
    }

    /// What `send` would return now.
    fn send_status(&self) -> SendStatus {
        each_transport!(*self, ws => ws.send_status())
    }

    fn drops_message(&self) -> bool {
        each_transport!(*self, ws => ws.drops_message())
    }

    fn write_message(
        &self,
        message: &[u8],
        opcode: Opcode,
        compress: bool,
        fin: bool,
    ) -> SendStatus {
        each_transport!(*self, ws => ws.write_message(message, opcode, compress, fin))
    }
}

impl topics::Receiver for AnyWebSocket<'_> {
    fn receive<'a>(self, messages: impl Iterator<Item = &'a topics::Message>) {
        each_transport!(self, ws => ws.deliver(messages))
    }
}

/// How a connection ends without a closing handshake.
#[derive(Clone, Copy)]
pub(crate) enum Abort {
    Close,
    Timeout,
    /// Nothing more is sent, not even what is buffered.
    Failure,
}

/// What carries the frames of a WebSocket. The provided methods are the WebSocket on it.
pub(crate) trait Transport<'a>: Copy + Into<AnyWebSocket<'a>> {
    fn state(self) -> &'a State;

    fn context(self) -> &'a WebSocketUpgradeContext;

    /// For reading and for writing.
    fn is_closed(self) -> bool;

    fn memory_cost(self) -> usize;

    fn get_buffered_amount(self) -> usize;

    fn get_remote_address<'b>(self, buf: &'b mut [u8]) -> Option<&'b [u8]>;

    /// Run `f` while what it sends is held back, to go out at once.
    fn cork<R>(self, f: impl FnOnce() -> R) -> R;

    /// Until [`Self::uncork`].
    fn cork_for_event(self);

    fn uncork(self);

    /// The timeout handler runs after that many seconds, or never after 0.
    fn set_timeout(self, seconds: u16);

    fn is_paused(self) -> bool;

    fn pause_reading(self);

    fn resume_reading(self);

    /// For a peer that does not read. The close handler runs later.
    fn stop_reading(self);

    /// True if some of the frame waits for the peer to read.
    fn write_frame(self, payload: &[u8], opcode: Opcode, flags: Flags) -> bool;

    /// As [`Self::write_frame`], for a long payload that would otherwise be copied. None if nothing may overtake what is held back.
    fn write_long_frame(self, _payload: &[u8], _opcode: Opcode, _fin: bool) -> Option<bool> {
        None
    }

    /// One that does not count as activity.
    fn write_ping(self);

    /// Ends the sending side after what is buffered.
    fn finish(self);

    /// The close handler has run when this returns.
    fn abort(self, abort: Abort);

    fn behavior(self) -> WebSocketBehavior {
        self.context().behavior.get()
    }

    fn topics(self) -> &'a RefCell<Topics<AnyWebSocket<'static>>> {
        &self.context().app.get().topics
    }

    fn emit(self, event: Event<'_>) {
        (self.context().emit)(self.state().user_data, &self.into(), event);
    }

    fn restart_idle_timeout(self) {
        self.set_timeout(self.context().timeouts.get().idle);
        self.state().has_timed_out.set(false);
    }

    /// Stops reading and suspends the idle timeout.
    fn pause(self) {
        if !self.has_stopped_reading() {
            self.pause_reading();
            self.set_timeout(0);
        }
    }

    fn resume(self) {
        if self.is_paused() {
            self.resume_reading();
            if !self.is_closed() {
                self.restart_idle_timeout();
            }
        }
    }

    fn has_stopped_reading(self) -> bool {
        self.is_closed() || self.state().is_shutting_down()
    }

    /// What `send` would return now.
    fn send_status(self) -> SendStatus {
        let limit = self.behavior().max_backpressure as usize;
        match self.get_buffered_amount() {
            0 => SendStatus::Success,
            buffered if limit != 0 && limit < buffered => SendStatus::Dropped,
            _ => SendStatus::Backpressure,
        }
    }

    /// What its topics queued for it.
    fn deliver<'m>(self, messages: impl Iterator<Item = &'m topics::Message>) {
        self.cork(|| {
            for message in messages.take_while(|_| !self.drops_message()) {
                self.write_message(&message.payload, message.opcode, message.compress, true);
            }
        });
    }

    fn drops_message(self) -> bool {
        let drops = self.send_status() == SendStatus::Dropped;
        if drops && self.behavior().close_on_backpressure_limit {
            self.stop_reading();
        }
        drops
    }

    fn send(self, message: &[u8], opcode: Opcode, compress: bool, fin: bool) -> SendStatus {
        if self.drops_message() {
            return SendStatus::Dropped;
        }
        if let Some(subscriber) = self.state().subscriber.get() {
            self.topics().borrow_mut().drain(subscriber);
        } else if message.len() >= LONG_MESSAGE_LEN
            && !compress
            && let Some(has_backpressure) = self.write_long_frame(message, opcode, fin)
        {
            return self.after_write(has_backpressure);
        }
        self.write_message(message, opcode, compress, fin)
    }

    fn write_message(
        self,
        message: &[u8],
        opcode: Opcode,
        compress: bool,
        fin: bool,
    ) -> SendStatus {
        if compress && fin {
            self.write_compressed(message, opcode)
        } else {
            self.send_frame(
                message,
                opcode,
                if fin { Flags::Final } else { Flags::None },
            )
        }
    }

    #[inline(never)]
    fn write_compressed(self, message: &[u8], opcode: Opcode) -> SendStatus {
        let state = self.state();
        if message.is_empty()
            || !matches!(opcode, Opcode::Text | Opcode::Binary)
            || !state.reader.borrow().allows_compression()
            || self.behavior().compression & COMPRESSOR_MASK == 0
        {
            return self.send_frame(message, opcode, Flags::Final);
        }
        let shared = self.context().app.get().shared();
        let out = &mut *shared.compressed.borrow_mut();
        let is_compressed = match &mut *state.compressor.borrow_mut() {
            Some(compressor) => compressor.compress(message, out),
            None => shared.compressor.borrow_mut().compress(message, out),
        };
        if is_compressed {
            self.send_frame(out, opcode, Flags::FinalCompressed)
        } else {
            self.send_frame(message, opcode, Flags::Final)
        }
    }

    fn send_frame(self, payload: &[u8], opcode: Opcode, flags: Flags) -> SendStatus {
        self.after_write(self.write_frame(payload, opcode, flags))
    }

    fn after_write(self, has_backpressure: bool) -> SendStatus {
        if has_backpressure {
            self.state().needs_drain_event.set(true);
            return SendStatus::Backpressure;
        }
        if !self.behavior().is_ws_package && !self.is_paused() {
            self.restart_idle_timeout();
        }
        SendStatus::Success
    }

    /// Without a closing handshake.
    fn close(self) {
        if self.has_stopped_reading() {
            return;
        }
        self.drain_topics();
        self.uncork();
        // Callers rely on the close handler having run.
        self.abort(Abort::Close);
    }

    fn end(self, code: i32, message: &[u8]) {
        if self.behavior().is_ws_package {
            self.send_close_frame(code, message);
        } else {
            self.conclude(code, message);
        }
    }

    fn conclude(self, code: i32, message: &[u8]) {
        if self.shut_down(code, message) {
            self.emit(Event::Close(code, message));
        }
    }

    /// Only the first call sends it.
    fn send_close_frame(self, code: i32, message: &[u8]) {
        if !self.state().is_close_frame_sent.replace(true) {
            self.drain_topics();
            self.leave_topics();
            let mut payload = [0; MAX_CONTROL_PAYLOAD];
            let message = &message[..message.len().min(MAX_CONTROL_PAYLOAD - 2)];
            payload[..2].copy_from_slice(&(code as u16).to_be_bytes());
            payload[2..][..message.len()].copy_from_slice(message);
            let len = match code as u16 {
                0 | 1005 | 1006 => 0,
                _ => 2 + message.len(),
            };
            self.send_frame(&payload[..len], Opcode::Close, Flags::Final);
        }
        self.uncork();
    }

    /// The Close frame, then the end of the sending side. False if that has begun before.
    fn shut_down(self, code: i32, message: &[u8]) -> bool {
        if self.state().is_shutting_down.replace(true) {
            return false;
        }
        self.send_close_frame(code, message);
        self.finish();
        self.set_timeout(self.context().timeouts.get().answer);
        // To see the peer end its side.
        self.resume_reading();
        true
    }

    fn fail(self, failure: Failure) {
        let (code, reason) = failure.close();
        let reason = if self.behavior().is_ws_package {
            b""
        } else {
            reason
        };
        if self.shut_down(code.into(), reason) {
            self.emit_failure(failure);
        }
    }

    fn emit_failure(self, failure: Failure) {
        if !self.behavior().is_ws_package {
            return self.emit(Event::Close(1006, failure.close().1));
        }
        let (kind, number) = failure.for_ws_package();
        let mut digits = bun_core::fmt::ItoaBuf::new();
        let digits = number.map(|number| bun_core::fmt::itoa(&mut digits, number));
        self.emit(Event::Close(-kind, digits.unwrap_or_default()));
    }

    /// Closes the connection with 1011 after failing to allocate a copy of an incoming message. It must not allocate either.
    fn fail_out_of_memory(self) {
        if self.state().is_shutting_down() {
            return;
        }
        self.leave_topics();
        if self.get_buffered_amount() == 0 {
            return self.fail(Failure::OutOfMemory);
        }
        // A Close frame would grow the buffer.
        self.state().is_shutting_down.set(true);
        self.emit_failure(Failure::OutOfMemory);
        self.abort(Abort::Failure);
    }

    fn subscribe(self, topic: &[u8]) -> bool {
        if self.is_closed() {
            return false;
        }
        let mut topics = self.topics().borrow_mut();
        let slot = &self.state().subscriber;
        // SAFETY: it is open (checked above), and `on_closed` removes the subscriber that stores `this`.
        let this = unsafe { self.into().detach() };
        let subscriber = slot.get().unwrap_or_else(|| topics.add_subscriber(this));
        slot.set(Some(subscriber));
        topics.subscribe(subscriber, topic);
        true
    }

    fn unsubscribe(self, topic: &[u8]) -> bool {
        let Some(subscriber) = self.state().subscriber.get() else {
            return false;
        };
        let mut topics = self.topics().borrow_mut();
        let was_subscribed = topics.unsubscribe(subscriber, topic);
        if topics.names(subscriber).len() == 0 {
            topics.drain(subscriber);
            topics.remove_subscriber(subscriber);
            self.state().subscriber.set(None);
        }
        was_subscribed
    }

    fn is_subscribed(self, topic: &[u8]) -> bool {
        let subscriber = self.state().subscriber.get();
        subscriber.is_some_and(|subscriber| self.topics().borrow().is_subscribed(subscriber, topic))
    }

    /// `f` must leave the subscriptions of the app as they are.
    fn subscriptions<R>(self, f: impl FnOnce(&mut dyn ExactSizeIterator<Item = &[u8]>) -> R) -> R {
        match self.state().subscriber.get() {
            Some(subscriber) => f(&mut self.topics().borrow().names(subscriber)),
            None => f(&mut core::iter::empty()),
        }
    }

    /// To all but this one.
    fn publish(self, topic: &[u8], message: &[u8], opcode: Opcode, compress: bool) -> SendStatus {
        let sender = self.state().subscriber.get();
        let app = self.context().app;
        app.publish_from(sender, topic, message, opcode, compress)
    }

    fn drain_topics(self) {
        if let Some(subscriber) = self.state().subscriber.get() {
            self.topics().borrow_mut().drain(subscriber);
        }
    }

    fn leave_topics(self) {
        if let Some(subscriber) = self.state().subscriber.take() {
            self.topics().borrow_mut().remove_subscriber(subscriber);
        }
    }

    fn read_early_frames(self) {
        let mut early_frames = self.state().early_frames.take();
        if !early_frames.is_empty() {
            self.on_data(&mut early_frames);
        }
    }

    /// The transport read `data`, which the frames are unmasked in.
    fn on_data(self, data: &mut [u8]) {
        let state = self.state();
        if self.has_stopped_reading() {
            return;
        }
        // The rest of what was read before a pause arrives after it too.
        if !self.is_paused() {
            self.set_timeout(self.context().timeouts.get().idle);
        }
        state.has_timed_out.set(false);

        self.cork_for_event();
        if let Err(failure) = self.read(data) {
            state.reader.borrow_mut().release();
            match failure {
                Failure::OutOfMemory => self.fail_out_of_memory(),
                _ => self.fail(failure),
            }
        }
        self.uncork();
    }

    fn read(self, mut input: &mut [u8]) -> Result<(), Failure> {
        let reader = &self.state().reader;
        let mut room = [MaybeUninit::uninit(); MAX_CONTROL_PAYLOAD];
        while !input.is_empty() {
            let max_len = self.behavior().max_payload_length;
            let message = (reader.borrow_mut()).read_frame(&mut input, max_len, &mut room);
            let Some(message) = message? else {
                continue;
            };
            self.handle(&message)?;
            if self.has_stopped_reading() {
                reader.borrow_mut().release();
                break;
            }
            if let Cow::Owned(buffer) = message.payload {
                reader.borrow_mut().reuse(buffer);
            }
        }
        Ok(())
    }

    fn handle(self, message: &Message<'_>) -> Result<(), Failure> {
        let payload = &*message.payload;
        match message.opcode {
            Opcode::Close => {
                let (code, reason) = parse_close(payload, !self.behavior().skip_utf8_validation)?;
                self.conclude(code.into(), reason);
            }
            Opcode::Ping => {
                if self.behavior().auto_pong
                    && !self.state().is_close_frame_sent.get()
                    && self.get_buffered_amount() <= AUTO_PONG_BACKPRESSURE_LIMIT
                {
                    self.send(payload, Opcode::Pong, false, true);
                }
                self.emit(Event::Ping(payload));
            }
            Opcode::Pong => self.emit(Event::Pong(payload)),
            opcode if message.is_compressed => {
                let shared = self.context().app.get().shared();
                let max_len = self.behavior().max_payload_length as usize;
                let mut out = shared.decompressed.take();
                let result = match &mut *self.state().decompressor.borrow_mut() {
                    Some(decompressor) => decompressor.decompress(payload, &mut out, max_len),
                    None => {
                        (shared.decompressor.borrow_mut()).decompress(payload, &mut out, max_len)
                    }
                };
                let result = match result {
                    Ok(()) => self.emit_message(&out, opcode),
                    Err(InflateError::Corrupt) => Err(Failure::CompressedData),
                    Err(InflateError::TooLarge) => Err(Failure::MessageTooBig),
                    Err(InflateError::OutOfMemory) => return Err(Failure::OutOfMemory),
                };
                shared.decompressed.set(out);
                result?;
            }
            opcode => self.emit_message(payload, opcode)?,
        }
        Ok(())
    }

    fn emit_message(self, message: &[u8], opcode: Opcode) -> Result<(), Failure> {
        if opcode == Opcode::Text
            && !self.behavior().skip_utf8_validation
            && !strings::is_valid_utf8(message)
        {
            return Err(Failure::Text);
        }
        self.emit(Event::Message(message, opcode));
        Ok(())
    }

    /// The time that [`Self::set_timeout`] set has passed.
    fn on_timeout(self) {
        let state = self.state();
        if self.behavior().send_pings_automatically
            && !state.is_shutting_down()
            && !state.has_timed_out.replace(true)
        {
            self.set_timeout(self.context().timeouts.get().answer);
            self.write_ping();
        } else {
            self.abort(Abort::Timeout);
        }
    }

    /// The transport is gone. `reason` is for a close handler that has not run yet.
    fn on_closed(self, reason: &[u8]) {
        let state = self.state();
        if !state.is_shutting_down.replace(true) {
            self.leave_topics();
            self.emit(Event::Close(1006, reason));
        }
        self.leave_topics();
        state.reader.borrow_mut().release();
        state.compressor.take();
        state.decompressor.take();
        state.early_frames.take();
    }
}

/// `uWS::AsyncSocket`: a socket whose ext data starts with an `AsyncSocketData`.
#[repr(transparent)]
pub(crate) struct AsyncSocket(us_socket_t);

impl core::ops::Deref for AsyncSocket {
    type Target = us_socket_t;
    fn deref(&self) -> &us_socket_t {
        &self.0
    }
}

fn state_ptr(socket: &us_socket_t) -> *mut State {
    socket.ext_ptr::<u8>().wrapping_add(STATE_OFFSET).cast()
}

/// A WebSocket that is the whole of its connection: a socket that has been upgraded.
#[repr(transparent)]
pub struct SocketWebSocket(AsyncSocket);

impl SocketWebSocket {
    /// SAFETY: `socket` has been upgraded, and no method is called on the result after uSockets has freed `socket`.
    unsafe fn from_us_socket<'a>(socket: *mut us_socket_t) -> &'a Self {
        // SAFETY: fn contract.
        unsafe { &*socket.cast() }
    }

    fn us_socket(&self) -> *mut us_socket_t {
        self.0.as_mut_ptr()
    }

    fn socket(&self) -> &AsyncSocket {
        &self.0
    }

    /// After what is buffered. True if something still is.
    fn write(&self, bytes: &[u8]) -> bool {
        c::uws_socket_write(self.socket(), &UsIoVec::new(bytes))
    }

    fn cork_always<R>(&self, f: impl FnOnce() -> R) -> R {
        // SAFETY: the socket is uncorked below.
        unsafe { c::uws_socket_cork(self.socket()) };
        let result = f();
        c::uws_socket_uncork(self.socket());
        result
    }
}

impl<'a> Transport<'a> for &'a SocketWebSocket {
    fn state(self) -> &'a State {
        // SAFETY: initialized by `take_socket`.
        unsafe { &*state_ptr(&self.0) }
    }

    fn context(self) -> &'a WebSocketUpgradeContext {
        // SAFETY: the owner of its group, which lasts as long as the app.
        unsafe { &*self.socket().group_owner() }
    }

    fn is_closed(self) -> bool {
        self.socket().is_closed()
    }

    fn memory_cost(self) -> usize {
        c::uws_socket_buffer_capacity(self.socket())
    }

    fn get_buffered_amount(self) -> usize {
        c::uws_socket_buffered_amount(self.socket())
    }

    fn get_remote_address<'b>(self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        self.socket().remote_address(buf).ok()
    }

    fn cork<R>(self, f: impl FnOnce() -> R) -> R {
        if c::uws_socket_is_corked(self.socket()) {
            return f();
        }
        self.cork_always(f)
    }

    fn cork_for_event(self) {
        // SAFETY: `on_data` uncorks the socket.
        unsafe { c::uws_socket_cork(self.socket()) };
    }

    fn uncork(self) {
        c::uws_socket_uncork(self.socket());
    }

    fn set_timeout(self, seconds: u16) {
        self.socket().set_timeout(seconds.into());
    }

    fn is_paused(self) -> bool {
        c::uws_socket_is_paused(self.socket())
    }

    fn pause_reading(self) {
        self.socket().pause();
    }

    fn resume_reading(self) {
        self.socket().resume();
    }

    fn stop_reading(self) {
        self.socket().shutdown_read();
    }

    // One body with `write_message`, which every message that is sent goes through.
    #[inline]
    fn write_frame(self, payload: &[u8], opcode: Opcode, flags: Flags) -> bool {
        let len = WebsocketHeader::frame_size(payload.len(), false);
        let mut attribute = 0;
        // SAFETY: the buffer is filled below, and the socket is uncorked if this call corked it. The buffer is valid
        // for writes of `len` bytes until the next call on any socket.
        let buffer = unsafe {
            let buffer = c::uws_socket_send_buffer(self, len, &mut attribute);
            core::slice::from_raw_parts_mut(buffer, len)
        };
        let (_, rest) = write_unmasked_head(buffer, opcode, payload.len(), flags);
        rest.write_copy_of_slice(payload);
        match attribute {
            c::NEEDS_DRAIN => self.write(b""),
            c::NEEDS_UNCORK => c::uws_socket_uncork(self.socket()),
            _ => false,
        }
    }

    fn write_long_frame(self, payload: &[u8], opcode: Opcode, fin: bool) -> Option<bool> {
        if self.socket().kind() != SocketKind::UwsWs
            || self.get_buffered_amount() != 0
            || c::uws_socket_has_corked_bytes(self.socket())
        {
            return None;
        }
        let mut head = [MaybeUninit::uninit(); 10];
        let flags = if fin { Flags::Final } else { Flags::None };
        let (head, _) = write_unmasked_head(&mut head, opcode, payload.len(), flags);
        let at_once = payload.len().min(c_int::MAX as usize - head.len());
        let written = self.socket().write2(head, &payload[..at_once]) as usize;
        let has_backpressure = written != head.len() + payload.len();
        if has_backpressure {
            for rest in [
                &head[written.min(head.len())..],
                &payload[written.saturating_sub(head.len())..],
            ] {
                c::uws_socket_buffer(self, &UsIoVec::new(rest));
            }
            c::uws_socket_uncork_without_sending(self.socket());
        }
        Some(has_backpressure)
    }

    fn write_ping(self) {
        self.write(b"\x89\x00");
    }

    fn finish(self) {
        if self.get_buffered_amount() == 0 {
            self.socket().shutdown();
        }
    }

    fn abort(self, abort: Abort) {
        match abort {
            Abort::Close => {
                self.socket().close(CloseCode::fast_shutdown);
                if !self.socket().is_closed() {
                    self.socket().close(CloseCode::failure);
                }
            }
            Abort::Timeout => {
                // With a reason, TLS does not wait to send what it holds.
                let reason = TIMEOUT_REASON.as_ptr().cast_mut().cast();
                self.socket()
                    .close_with_reason(CloseCode::fast_shutdown, reason);
            }
            Abort::Failure => self.socket().close(CloseCode::failure),
        }
    }
}

static VTABLE: VTable<SocketWebSocket> = VTable {
    on_open: None,
    on_data: Some(on_data),
    on_fd: None,
    on_writable: Some(on_writable),
    on_close: Some(on_close),
    on_timeout: Some(on_timeout),
    on_end: Some(on_end),
    on_connect_error: None,
    on_connecting_error: None,
    on_handshake: None,
};

extern "C" fn on_data(ws: &SocketWebSocket, data: *mut u8, len: c_int) -> *mut us_socket_t {
    let socket = ws.us_socket();
    ws.read_early_frames();
    // SAFETY: the loop lends what it read for the call.
    ws.on_data(unsafe { core::slice::from_raw_parts_mut(data, len as usize) });
    socket
}

extern "C" fn on_writable(ws: &SocketWebSocket) -> *mut us_socket_t {
    let socket = ws.us_socket();
    // `resume` polls for writable too.
    if !ws.is_paused() {
        ws.read_early_frames();
    }
    if ws.socket().is_closed() || ws.socket().is_shutdown() {
        return socket;
    }
    let state = ws.state();
    let before = ws.get_buffered_amount();
    ws.write(b"");
    let after = ws.get_buffered_amount();

    if before == 0 || before > after {
        if state.is_shutting_down() {
            ws.set_timeout(ws.context().timeouts.get().answer);
        } else if !ws.is_paused() {
            ws.restart_idle_timeout();
        }
    }
    if state.is_shutting_down() {
        if after == 0 {
            ws.socket().shutdown();
        }
    } else if before > after || (before == 0 && state.needs_drain_event.get()) {
        // An empty buffer is not enough: `pause` and `resume` poll for writable too.
        state.needs_drain_event.set(after != 0);
        ws.emit(Event::Drain);
    }
    socket
}

extern "C" fn on_close(ws: &SocketWebSocket, _: c_int, reason: *mut c_void) -> *mut us_socket_t {
    let socket = ws.us_socket();
    #[cfg(windows)]
    Loop::get().unref();
    // SAFETY: uSockets calls `on_close` once per socket.
    unsafe { c::uws_socket_on_upgraded_close(ws) };
    ws.on_closed(if reason.is_null() {
        b""
    } else {
        TIMEOUT_REASON
    });
    c::uws_socket_clear_buffer(ws);
    socket
}

extern "C" fn on_timeout(ws: &SocketWebSocket) -> *mut us_socket_t {
    let socket = ws.us_socket();
    ws.on_timeout();
    socket
}

extern "C" fn on_end(ws: &SocketWebSocket) -> *mut us_socket_t {
    let socket = ws.us_socket();
    ws.read_early_frames();
    c::uws_socket_uncork_without_sending(ws.socket());
    ws.socket().close(CloseCode::normal);
    socket
}

mod c {
    use super::*;

    /// `uWS::SendBufferAttribute`
    pub(super) const NEEDS_DRAIN: c_int = 1;
    pub(super) const NEEDS_UNCORK: c_int = 2;

    unsafe extern "C" {
        pub(super) safe fn uws_loop_add_tick_handler(
            key: *const c_void,
            handler: extern "C" fn(*const c_void),
        );
        pub(super) safe fn uws_loop_remove_tick_handler(key: *const c_void);
        pub(super) safe fn uws_loop_shared_deflate() -> *const c_void;
        pub(super) fn uws_res_destroy_for_upgrade(ssl: c_int, socket: &us_socket_t);
        pub(super) safe fn uws_res_end_upgrade_headers(res: &Http1Response);
        pub(super) safe fn uws_res_parked_bytes(res: &Http1Response, len: &mut usize) -> *const u8;
        /// SAFETY: called once per socket, from its `on_close` handler.
        pub(super) fn uws_socket_on_upgraded_close(socket: &SocketWebSocket);
        pub(super) safe fn uws_socket_next(socket: &us_socket_t) -> *mut us_socket_t;
        pub(super) safe fn uws_socket_is_paused(socket: &us_socket_t) -> bool;
        /// SAFETY: `socket` is open, or the caller uncorks it before uSockets frees it.
        pub(super) fn uws_socket_cork(socket: &AsyncSocket);
        pub(super) safe fn uws_socket_uncork(socket: &AsyncSocket) -> bool;
        pub(super) safe fn uws_socket_uncork_without_sending(socket: &AsyncSocket);
        pub(super) safe fn uws_socket_is_corked(socket: &AsyncSocket) -> bool;
        pub(super) safe fn uws_socket_has_corked_bytes(socket: &AsyncSocket) -> bool;
        /// SAFETY: same contract as `uws_socket_cork`: this call corked `socket` if `attribute` is `NEEDS_UNCORK`.
        /// The caller initializes all `len` bytes.
        pub(super) fn uws_socket_send_buffer(
            socket: &SocketWebSocket,
            len: usize,
            attribute: &mut c_int,
        ) -> *mut MaybeUninit<u8>;
        pub(super) safe fn uws_socket_write(socket: &AsyncSocket, bytes: &UsIoVec<'_>) -> bool;
        pub(super) safe fn uws_socket_buffer(socket: &SocketWebSocket, bytes: &UsIoVec<'_>);
        pub(super) safe fn uws_socket_buffered_amount(socket: &AsyncSocket) -> usize;
        pub(super) safe fn uws_socket_buffer_capacity(socket: &AsyncSocket) -> usize;
        pub(super) safe fn uws_socket_clear_buffer(socket: &SocketWebSocket);
    }
}
