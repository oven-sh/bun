//! The HTTP/1 connections of a server. Derives from uWebSockets (LICENSE.md).

pub(crate) mod events;
pub(crate) mod node;
mod response;

use core::cell::{Cell, RefCell, UnsafeCell};
use core::ffi::c_void;
use core::mem::{MaybeUninit, offset_of, take};
use core::ptr;

use bun_http_types::Method::Method;
use bun_http_types::router::{Parameters, Router};
use bun_http1::request::{Request, RequestError, RequestParser};

use crate::app::{ConnectionChange, Context};
use crate::async_socket::{AsyncSocket, SocketData};
use crate::idle_timeout::IdleTimeout;
use crate::request::{self, Handle as _, Routed};
use crate::response::State;
use crate::web_socket::UpgradeRoute;
use crate::{SocketKind, us_socket_t, uws_res};

pub(crate) type OnWritable = fn(&uws_res, u64, *mut c_void) -> bool;
pub(crate) type OnEvent = fn(&uws_res, *mut c_void);
pub(crate) type OnData = fn(&uws_res, &[u8], bool, *mut c_void);

/// The ext of the socket. Never dropped: the close event empties it, under calls that still use it. HttpResponse.h mirrors the start.
#[repr(C)]
pub(crate) struct Connection {
    socket: SocketData,
    state: Cell<State>,
    /// Pipelined ones of `node:http`, until they get the connection.
    queued_responses: Cell<u32>,
    received_since_timeout: Cell<u32>,
    /// Of the names and values that `write_header` has written.
    fields_len: Cell<u32>,
    idle_timeout: Cell<u8>,
    pauses: Cell<Pause>,
    /// How much of HTTP/2's preface was held back, until the protocol is decided.
    preface_len: Cell<Option<u8>>,
    parse_error: Cell<Option<RequestError>>,
    is_node: Cell<bool>,
    is_idle: Cell<bool>,
    /// From the accept, or the end of the TLS handshake, until it is reported as gone.
    is_open: Cell<bool>,
    /// From the accept until it is reported as gone.
    is_counted: Cell<bool>,
    is_parked: Cell<bool>,
    is_parsing: Cell<bool>,
    is_vacated: Cell<bool>,
    /// The next owner has what follows the head in the read.
    is_rest_of_read_taken: Cell<bool>,
    has_complete_head: Cell<bool>,
    has_reported_request_timeout: Cell<bool>,
    user_data: Cell<*mut c_void>,
    writable_user_data: Cell<*mut c_void>,
    on_writable: Cell<Option<OnWritable>>,
    on_aborted: Cell<Option<OnEvent>>,
    on_data: Cell<Option<OnData>>,
    on_timeout: Cell<Option<OnEvent>>,
    /// How much of the body `end` and `try_end` have written.
    offset: Cell<u64>,
    idle_timer: IdleTimeout,
    /// 0 unless `node:http` waits for the rest of a request.
    request_start_ms: Cell<u64>,
    bytes_read: Cell<u64>,
    http: MaybeUninit<Http>,
}

/// What another protocol writes over.
struct Http {
    parser: UnsafeCell<RequestParser>,
    parked: Cell<Parked>,
    /// The last chunk, with the trailer section.
    last_chunk: Cell<Box<[u8]>>,
    /// How much more of the request body the handler may get.
    body_budget: Cell<u64>,
    _room_for_web_socket: u64,
}

bitflags::bitflags! {
    /// Why nothing is read.
    #[derive(Clone, Copy)]
    struct Pause: u8 {
        /// The reader of the request body is full.
        const BODY = 1;
        const PARKED_BYTES = 2;
        /// The responses of `node:http` are backed up.
        const FLOOD = 4;
        /// The JS socket has stopped reading.
        const SOCKET = 8;
    }
}

/// What `Bun.serve()` has read behind a request whose response is pending.
#[derive(Default)]
struct Parked {
    bytes: Vec<u8>,
    start: usize,
}

/// What a read parses.
enum Input<'a> {
    Lent(&'a mut [u8]),
    Owned(Parked),
}

impl Input<'_> {
    fn bytes(&mut self) -> &mut [u8] {
        match self {
            Self::Lent(bytes) => bytes,
            Self::Owned(parked) => &mut parked.bytes[parked.start..],
        }
    }
}

impl Parked {
    fn len(&self) -> usize {
        self.bytes.len() - self.start
    }

    /// What follows the first `consumed` bytes.
    fn append(&mut self, input: Input<'_>, consumed: usize) {
        match input {
            // Or each request would cost a copy of those behind it.
            Input::Owned(mut owned) if owned.len() - consumed >= owned.bytes.len() / 2 => {
                debug_assert!(self.bytes.is_empty());
                owned.start += consumed;
                *self = owned;
            }
            mut input => {
                self.bytes.drain(..take(&mut self.start));
                self.bytes.extend_from_slice(&input.bytes()[consumed..]);
            }
        }
    }
}

pub(crate) const VACATED_OFFSET: usize = offset_of!(Connection, http);
pub(crate) const VACATED_LEN: usize = size_of::<Http>();

const _: () = assert!(offset_of!(Connection, socket.node_socket) == 0);
const _: () = assert!(offset_of!(Connection, state) == 48);
const _: () = assert!(offset_of!(Connection, queued_responses) == 52);
// With the socket, it fits a block of 384 bytes.
const _: () = assert!(size_of::<Connection>() <= 304);

impl Connection {
    fn new(is_node: bool, default_max_head_len: usize) -> Self {
        Self {
            socket: SocketData::default(),
            state: Cell::new(State::empty()),
            queued_responses: Cell::new(0),
            received_since_timeout: Cell::new(0),
            fields_len: Cell::new(0),
            idle_timeout: Cell::new(0),
            pauses: Cell::new(Pause::empty()),
            preface_len: Cell::new(Some(0)),
            parse_error: Cell::new(None),
            is_node: Cell::new(is_node),
            is_idle: Cell::new(false),
            is_open: Cell::new(false),
            is_counted: Cell::new(true),
            is_parked: Cell::new(false),
            is_parsing: Cell::new(false),
            is_vacated: Cell::new(false),
            is_rest_of_read_taken: Cell::new(false),
            has_complete_head: Cell::new(false),
            has_reported_request_timeout: Cell::new(false),
            user_data: Cell::new(ptr::null_mut()),
            writable_user_data: Cell::new(ptr::null_mut()),
            on_writable: Cell::new(None),
            on_aborted: Cell::new(None),
            on_data: Cell::new(None),
            on_timeout: Cell::new(None),
            offset: Cell::new(0),
            idle_timer: IdleTimeout::default(),
            request_start_ms: Cell::new(0),
            bytes_read: Cell::new(0),
            http: MaybeUninit::new(Http {
                parser: UnsafeCell::new(RequestParser::new(default_max_head_len)),
                parked: Cell::default(),
                last_chunk: Cell::default(),
                body_budget: Cell::new(u64::MAX),
                _room_for_web_socket: 0,
            }),
        }
    }

    fn http(&self) -> &Http {
        assert!(!self.is_vacated.get());
        // SAFETY: from `new`, and not written over.
        unsafe { self.http.assume_init_ref() }
    }

    /// Any of them.
    fn has(&self, flags: State) -> bool {
        self.state.get().intersects(flags)
    }

    fn has_all(&self, flags: State) -> bool {
        self.state.get().contains(flags)
    }

    fn mark(&self, flags: State) {
        self.state.update(|state| state | flags);
    }

    fn unmark(&self, flags: State) {
        self.state.update(|state| state - flags);
    }

    /// One of the `HTTP_BODY_` values.
    fn framing(&self) -> State {
        self.state.get() & State::HTTP_BODY_NONE
    }

    fn with_parser<R>(&self, f: impl FnOnce(&mut RequestParser) -> R) -> R {
        // SAFETY: neither `f` nor the read, while it borrows the parser, calls out.
        f(unsafe { &mut *self.http().parser.get() })
    }

    fn is_tunnel(&self) -> bool {
        self.with_parser(|parser| parser.is_tunnel)
    }

    fn has_partial_head(&self) -> bool {
        self.with_parser(|parser| parser.has_partial_head())
    }

    fn is_receiving_request(&self) -> bool {
        self.with_parser(|parser| parser.has_incomplete_body() || parser.has_partial_head())
    }

    /// Returns how much is parked.
    #[cold]
    fn park(&self, input: Input<'_>, consumed: usize) -> usize {
        let mut parked = self.take_parked();
        parked.append(input, consumed);
        let len = parked.len();
        self.http().parked.set(parked);
        self.mark(State::HTTP_HAS_PARKED_BYTES);
        len
    }

    fn take_parked(&self) -> Parked {
        self.unmark(State::HTTP_HAS_PARKED_BYTES);
        self.http().parked.take()
    }

    /// What arrives while something is parked goes behind it.
    fn parks_next_request(&self) -> bool {
        self.has(State::HTTP_RESPONSE_PENDING | State::HTTP_HAS_PARKED_BYTES)
    }

    /// What the head that was just parsed says about its response.
    fn state_for_request(&self, is_http_1_0: bool) -> State {
        if is_http_1_0 {
            State::HTTP_ANCIENT_REQUEST | State::HTTP_CONNECTION_CLOSE
        } else if self.with_parser(|parser| parser.is_closing) {
            State::HTTP_CONNECTION_CLOSE
        } else {
            State::empty()
        }
    }

    fn begin_response(&self, for_request: State) {
        self.offset.set(0);
        (self.state).update(|state| {
            state & State::OF_CONNECTION | State::HTTP_RESPONSE_PENDING | for_request
        });
        self.is_idle.set(false);
    }

    fn owes_response(&self) -> bool {
        self.has(State::HTTP_RESPONSE_PENDING) || self.queued_responses.get() != 0
    }

    /// The application still owes it, or the rest of a body that it streams.
    fn is_response_undetermined(&self) -> bool {
        self.has(State::HTTP_RESPONSE_PENDING)
            && !self.has(State::HTTP_END_CALLED | State::HTTP_FIXED_LENGTH_FILE_BODY)
    }

    fn clear_response_handlers(&self) {
        self.on_writable.set(None);
        self.writable_user_data.set(ptr::null_mut());
        self.on_aborted.set(None);
        self.on_timeout.set(None);
    }

    /// A peer that has ended still gets answers to what it sent before.
    fn closes_after_response(&self) -> bool {
        self.has(State::HTTP_CONNECTION_CLOSE | State::HTTP_NODE_CLOSE_AFTER_DRAIN)
            || (self.has(State::HTTP_NODE_RECEIVED_FIN)
                && !self.has(State::HTTP_HAS_PARKED_BYTES)
                && self.queued_responses.get() == 0)
            || (self.has(State::HTTP_CLOSE_WHEN_IDLE) && self.is_idle.get())
    }

    /// RFC 9112 §9.6: nothing that arrives now is a request.
    fn is_draining_before_close(&self) -> bool {
        self.has(State::HTTP_CONNECTION_CLOSE) && !self.has(State::HTTP_RESPONSE_PENDING)
    }

    fn free_buffers(&self) {
        self.with_parser(RequestParser::release);
        self.take_parked();
        self.http().last_chunk.take();
    }

    fn vacate(&self) {
        self.free_buffers();
        self.is_vacated.set(true);
    }
}

impl uws_res {
    /// SAFETY: an `App` has accepted `socket`.
    pub unsafe fn of(socket: &us_socket_t) -> &Self {
        Self::opaque_ref(socket.as_mut_ptr().cast())
    }

    pub(crate) fn socket(&self) -> &AsyncSocket {
        AsyncSocket::opaque_ref(self.as_mut_ptr().cast())
    }

    pub(crate) fn raw(&self) -> &us_socket_t {
        self.socket().raw()
    }

    fn connection(&self) -> &Connection {
        // SAFETY: as in `AsyncSocket::data`.
        unsafe { &*self.raw().ext_ptr() }
    }

    fn context<'a>(&self) -> &'a Context {
        assert!(!self.connection().is_vacated.get());
        // SAFETY: it is still in the group of one, which its server drops outside of a tick or at exit, once it has closed the sockets.
        unsafe { &*self.raw().group_owner() }
    }

    pub(crate) fn is_closed_or_upgraded(&self) -> bool {
        self.is_closed() || self.connection().is_vacated.get()
    }

    pub(crate) fn is_ssl(&self) -> bool {
        self.raw().kind() == SocketKind::UwsHttpTls
    }

    /// Once: it has closed, goes to another owner or only lingers.
    fn report_gone(&self) {
        let connection = self.connection();
        connection.is_open.set(false);
        if connection.is_counted.replace(false) {
            self.context().report(match connection.is_parked.get() {
                true => ConnectionChange::ParkedGone,
                false => ConnectionChange::Gone,
            });
        }
    }

    /// The caller gives the socket its next owner at once. Returns what was parked.
    fn leave(&self) -> Parked {
        let connection = self.connection();
        let parked = connection.take_parked();
        connection.mark(State::HTTP_END_CALLED);
        self.end_response();
        self.report_gone();
        connection.vacate();
        parked
    }

    /// With the 101 corked. The caller writes at `VACATED_OFFSET`. Returns what the client sent without waiting for the 101.
    pub(crate) fn vacate_for_web_socket(&self) -> Box<[u8]> {
        let Parked { bytes, start } = self.leave();
        self.connection().socket.node_socket.set(ptr::null_mut());
        if !self.connection().is_node.get() {
            // A paused WebSocket gets the messages ahead of a hangup when it resumes.
            self.raw().set_hangup_closes_unsent(false);
        }
        bytes[start..].into()
    }

    /// The caller writes at `VACATED_OFFSET`, and reports the close if this returns true.
    pub(crate) fn vacate_for_http2(&self) -> bool {
        self.socket().uncork_without_sending();
        self.socket().clear_buffer();
        self.connection().vacate();
        self.connection().is_counted.get()
    }
}

#[repr(C)]
pub(crate) struct Bytes {
    data: *const u8,
    len: usize,
}

impl From<&[u8]> for Bytes {
    fn from(bytes: &[u8]) -> Self {
        Self {
            data: bytes.as_ptr(),
            len: bytes.len(),
        }
    }
}

/// LTO does not inline a function that returns `Bytes`: clang and rustc give it different types.
pub(crate) type Out<'a> = &'a mut MaybeUninit<Bytes>;

#[unsafe(no_mangle)]
extern "C" fn Bun__Http1Request__target(request: &Request<'_>, out: Out<'_>) {
    out.write(request.target().into());
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Http1Request__afterHead(request: &Request<'_>, out: Out<'_>) {
    out.write(request.after_head().into());
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Http1Request__isHttp10(request: &Request<'_>) -> bool {
    request.is_http_1_0()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Http1Request__nextField(
    request: &Request<'_>,
    index: &mut usize,
    name: Out<'_>,
    value: Out<'_>,
) -> bool {
    request.field_at(*index).is_some_and(|field| {
        *index += 1;
        name.write(field.name.into());
        value.write(field.value.into());
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__RouteParameters__at(parameters: &Parameters<'_>, index: usize, out: Out<'_>) {
    out.write(parameters.get(index).copied().unwrap_or_default().into());
}

#[derive(Default)]
pub(crate) struct Routes {
    pub(crate) requests: request::Routes<uws_res, crate::Request>,
    /// They go first.
    pub(crate) upgrades: RefCell<Router<UpgradeRoute>>,
}

impl Routes {
    #[inline(never)]
    pub(crate) fn add_upgrade(&self, pattern: &[u8], route: UpgradeRoute) {
        (self.upgrades.borrow_mut()).add(Some(Method::GET), pattern, route);
    }

    fn find_upgrade<'a>(
        &self,
        path: &'a [u8],
        request: &mut Routed<'a, &Request<'_>>,
    ) -> Option<UpgradeRoute> {
        let upgrades = self.upgrades.borrow();
        if upgrades.is_empty() || request.head.field(b"sec-websocket-key")?.len() != 24 {
            return None;
        }
        upgrades.find(Method::GET, path, 0, &mut request.parameters)
    }

    /// False if no handler took it.
    fn dispatch(
        &self,
        response: &uws_res,
        (method, path): (Method, &[u8]),
        head: &Request<'_>,
        answers_expect: bool,
    ) -> bool {
        let write_continue = || {
            if answers_expect
                && let Some(expect) = head.field(b"expect")
                && expect.eq_ignore_ascii_case(b"100-continue")
                && !head.is_http_1_0()
            {
                response.answer_expect();
            }
        };
        let mut request = Routed::new(method, head);
        if method == Method::GET
            && let Some(upgrade) = self.find_upgrade(path, &mut request)
        {
            write_continue();
            upgrade.run(response, crate::Request::of(&request));
            debug_assert!(!request.has_yielded.get());
            return true;
        }
        (self.requests).dispatch(path, response, &mut request, write_continue)
    }
}
