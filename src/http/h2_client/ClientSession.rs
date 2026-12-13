//! One TCP+TLS connection running the HTTP/2 protocol for `fetch()`. Owns the
//! socket, the connection-scoped HPACK tables, and a map of active `Stream`s.

use core::cell::{Cell, RefCell};
use core::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::Error;
use bun_collections::{ArrayHashMap, VecExt};
use bun_core::strings;
use bun_http_types::h2::flow_control::{DEFAULT_WINDOW_SIZE, RecvWindow, SendWindow};
use bun_http_types::h2::frame::{ErrorCode, FrameHeader, FrameType, MAX_STREAM_ID};
use bun_http_types::h2::header_block::HeaderBlockAssembler;
use bun_http_types::h2::settings::DEFAULT_MAX_FRAME_SIZE;
use bun_http_types::h2::stream::State as StreamState;
use bun_ptr::RefPtr;

use super::stream::Stream;
use super::{dispatch, encode};
use crate::http_context::PeerVerification;
use crate::http_request_body::HTTPRequestBody;
use crate::http_thread::WriteMessageType;
use crate::internal_state::HTTPStage;
use crate::request_trace::Endpoints;
use crate::signals;
use crate::ssl_config;
use crate::{
    Carrier, HTTPClient, HTTPVerboseLevel, InFlightRequest, NewHTTPContext, Protocol,
    RequestBuffer, Response, StreamProgress,
};

const LOCAL_INITIAL_WINDOW_SIZE: u32 = super::LOCAL_INITIAL_WINDOW_SIZE;

/// An abort sends a liveness PING only if its request waited this long with no bytes read.
const LIVENESS_GRACE: Duration = Duration::from_secs(1);
/// Cap on the idle timer while a liveness PING is unanswered, unless
/// `BUN_CONFIG_HTTP_IDLE_TIMEOUT` is shorter. Go's default `PingTimeout`.
const PING_ACK_TIMEOUT_SECONDS: core::ffi::c_uint = 15;

// 31-/24-bit wire fields stored as u32; range asserts at use sites.
#[allow(non_camel_case_types)]
type u31 = u32;
#[allow(non_camel_case_types)]
type u24 = u32;

#[derive(bun_ptr::CellRefCounted)]
pub struct ClientSession {
    /// One ref moves between `active_h2_sessions`, while the socket ext points here, and the keep-alive pool.
    pub(crate) ref_count: Cell<u32>,
    /// Index in the context's `active_h2_sessions`, or `u32::MAX` when not listed.
    pub(crate) registry_index: Cell<u32>,
    /// Not borrowed across a re-dispatch: `HTTPContext::connect` borrows every listed session.
    pub(crate) state: RefCell<State>,
}

pub(crate) type Streams = ArrayHashMap<u31, Box<Stream>>;

/// A request detached from its stream, re-dispatched once `state` is released.
enum Redispatch {
    RetryFromH2(InFlightRequest),
    RetryOverHttp1(InFlightRequest),
    FollowRedirect(InFlightRequest),
}

pub(crate) struct State {
    pub(crate) conn: Conn,
    streams: Streams,
    /// Buffers inbound bytes until a frame is complete.
    read_buffer: Vec<u8>,
}

/// Connection-level state: all but the streams and the unparsed input.
pub(crate) struct Conn {
    pub(crate) encoder: bun_hpack::Encoder,
    pub(crate) decoder: bun_hpack::Decoder,
    /// HTTP/2 only ever runs over TLS in this client (ALPN "h2").
    pub(crate) socket: bun_uws::SocketCell<true>,

    /// Pool key. Owned copy so the session can outlive the originating client.
    pub(crate) hostname: Box<[u8]>,
    pub(crate) port: u16,
    pub(crate) ssl_config: Option<ssl_config::SharedPtr>,
    pub(crate) did_have_handshaking_error: bool,
    /// How the TLS peer was authenticated; carried into the keepalive pool and
    /// checked by the coalescing path so a caller only multiplexes onto a
    /// session verified the way it would verify a fresh one.
    pub(crate) verification: PeerVerification,
    /// The fetch session whose requests may multiplex onto this connection.
    pub(crate) pool: crate::PoolOptions,
    /// Once it has carried a traced request.
    endpoints: Option<Arc<Endpoints>>,

    /// Queued bytes for the socket; whole frames are written here and
    /// `flush()` drains as much as the socket accepts.
    pub(crate) write_buffer: bun_io::StreamBuffer,

    pub(crate) next_stream_id: u31,
    /// The inbound HEADERS + CONTINUATION sequence in progress.
    pub(crate) header_block: HeaderBlockAssembler,

    /// Cold-start coalesced requests parked until the server's first SETTINGS
    /// frame arrives so the real MAX_CONCURRENT_STREAMS cap can be honoured.
    pub(crate) pending_attach: Vec<InFlightRequest>,

    pub(crate) preface_sent: bool,
    pub(crate) settings_received: bool,
    pub(crate) goaway_received: bool,
    /// True while onData's deliver loop is running. retryFromH2/doRedirect
    /// re-dispatch may try to adopt back onto this same session; blocking
    /// that during delivery prevents `streams` mutation under iteration and
    /// the failAll → onClose → double-free path.
    pub(crate) delivering: bool,
    /// Set by `dispatchFrame` when the inbound batch carried a frame that
    /// advanced an active stream (HEADERS/DATA/WINDOW_UPDATE on a tracked id).
    /// `onData` only re-arms the idle timer when this is true so a server
    /// can't keep a stalled upload alive forever with bare PINGs.
    pub(crate) stream_progressed: bool,
    /// When the socket last delivered bytes.
    last_read: Instant,
    /// A liveness PING is unanswered: the session takes no new stream and is
    /// not pooled, and `rearm_timeout` bounds the wait for the ACK.
    pub(crate) awaiting_ping_ack: bool,
    /// The idle timer is armed for that wait, not for a request's own shorter timeout.
    ping_cap_armed: bool,
    /// A liveness PING went out since the last HEADERS or DATA. gRPC servers
    /// close a connection that sends several PINGs with neither in between:
    /// https://github.com/golang/go/issues/70575
    pub(crate) liveness_ping_spent: bool,
    pub(crate) fatal_error: Option<Error>,
    /// Reused by `write_request`: a request's fields, and their HPACK encoding.
    pub(crate) encode_scratch: Vec<u8>,

    pub(crate) remote_max_frame_size: u24,
    pub(crate) remote_max_concurrent_streams: u32,
    pub(crate) remote_initial_window_size: u32,
    /// Connection-level send window. Starts at the spec default regardless of
    /// SETTINGS; only WINDOW_UPDATE on stream 0 grows it.
    pub(crate) send_window: SendWindow,
    pub(crate) recv_window: RecvWindow,
}

impl ClientSession {
    /// `self` owns a ref while `body` runs, so no release inside `body` frees the session.
    fn enter<R>(self: RefPtr<Self>, body: impl FnOnce(&mut State, &RefPtr<Self>) -> R) -> R {
        body(&mut self.state.borrow_mut(), &self)
    }

    /// Socket onWritable entry point; see [`State::handle_writable`].
    pub(crate) fn on_writable(self: RefPtr<Self>) {
        self.enter(State::handle_writable);
    }

    /// Socket onClose entry point. The socket is already gone, so
    /// every stream fails and the registry's ref is released.
    pub(crate) fn on_close(self: RefPtr<Self>, err: Error) {
        self.enter(|s, session| s.fail_streams(session, err));
    }

    /// Socket onTimeout entry point; see [`Self::on_close`]. When the wait for
    /// the ACK of a liveness PING ran out, the connection is lost.
    pub(crate) fn on_timeout(self: RefPtr<Self>) {
        let err = if self.state.borrow().conn.ping_cap_armed {
            Error::ConnectionClosed
        } else {
            Error::Timeout
        };
        self.on_close(err);
    }

    /// Multiplex `client` onto an established (registered or pool-resumed)
    /// session; see [`State::adopt_client`].
    pub(crate) fn adopt(
        self: RefPtr<Self>,
        client: InFlightRequest,
    ) -> Result<(), InFlightRequest> {
        self.enter(|s, session| s.adopt_client(session, client))
    }

    /// Open the first stream on a session `create` just returned, for the
    /// client whose connect negotiated h2. Unlike [`Self::adopt`] this does not
    /// wait for the server's SETTINGS: the leader's stream carries the preface.
    pub(crate) fn attach_leader(self: RefPtr<Self>, client: InFlightRequest) {
        self.enter(|s, session| s.attach(session, client));
    }

    /// The request on the stream at `index` was aborted.
    pub(crate) fn abort_stream(self: RefPtr<Self>, index: usize) {
        self.enter(|s, session| {
            let opened_at = s.streams.values()[index].opened_at;
            s.detach_with_failure(index, crate::Error::Aborted);
            s.after_abort(session, s.conn.last_read.max(opened_at));
        });
    }

    /// A request in `pending_attach` was aborted.
    pub(crate) fn abort_parked(self: RefPtr<Self>, async_http_id: u64) {
        self.enter(|s, session| {
            let parked = &mut s.conn.pending_attach;
            let i = parked.iter().position(|c| c.async_http_id == async_http_id);
            parked
                .remove(i.expect("named by its carrier"))
                .fail(crate::Error::Aborted);
            s.after_abort(session, s.conn.last_read);
        });
    }

    /// HTTP-thread wake-up from `schedule_request_write`; see [`State::on_request_body`].
    pub(crate) fn stream_request_body(self: RefPtr<Self>, index: usize, message: WriteMessageType) {
        self.enter(|s, session| s.on_request_body(session, index, message));
    }

    /// See [`crate::HTTPClient::send_held_body`].
    pub(crate) fn resume_receive(self: RefPtr<Self>, index: usize) {
        self.enter(|s, session| {
            let Some(client) = &mut s.streams.values_mut()[index].client else {
                return;
            };
            if let Err(err) = client.send_held_body() {
                s.detach_with_failure(index, err);
                s.rearm_timeout();
                return s.maybe_release(session);
            }
            let waits_for_origin = !client.holds_off_receiving();
            s.replenish_window();
            if waits_for_origin {
                s.rearm_timeout();
            }
            if let Err(err) = s.conn.flush() {
                s.fail_all(session, err);
            }
        });
    }

    /// For a socket whose ALPN just selected h2: `register_h2`, `tag_as_h2` and [`Self::attach_leader`] follow.
    pub(crate) fn create(socket: bun_uws::SocketCell<true>, client: &HTTPClient) -> RefPtr<Self> {
        let this = RefPtr::new(ClientSession {
            ref_count: Cell::new(1),
            registry_index: Cell::new(u32::MAX),
            state: RefCell::new(State {
                streams: ArrayHashMap::default(),
                read_buffer: Vec::new(),
                conn: Conn {
                    encoder: bun_hpack::Encoder::new(),
                    decoder: bun_hpack::Decoder::new(),
                    socket,
                    hostname: Box::<[u8]>::from(client.connected_url().hostname),
                    port: client.connected_url().get_port_auto(),
                    ssl_config: client.tls_props.clone(),
                    did_have_handshaking_error: client.flags.did_have_handshaking_error,
                    verification: client.socket_verification(),
                    pool: client.pool,
                    endpoints: client.traced_endpoints(),
                    write_buffer: bun_io::StreamBuffer::default(),
                    next_stream_id: 1,
                    header_block: HeaderBlockAssembler::default(),
                    pending_attach: Vec::new(),
                    preface_sent: false,
                    settings_received: false,
                    goaway_received: false,
                    delivering: false,
                    stream_progressed: false,
                    last_read: Instant::now(),
                    awaiting_ping_ack: false,
                    ping_cap_armed: false,
                    liveness_ping_spent: false,
                    fatal_error: None,
                    encode_scratch: Vec::new(),
                    remote_max_frame_size: DEFAULT_MAX_FRAME_SIZE,
                    remote_max_concurrent_streams: 100,
                    remote_initial_window_size: DEFAULT_WINDOW_SIZE,
                    send_window: SendWindow::new(DEFAULT_WINDOW_SIZE),
                    recv_window: RecvWindow::new(LOCAL_INITIAL_WINDOW_SIZE),
                },
            }),
        });
        super::live_sessions.fetch_add(1, Ordering::Relaxed);
        this
    }

    /// For a request that was coalesced onto this session's connect; see [`State::park`].
    pub(crate) fn enqueue(self: RefPtr<Self>, client: InFlightRequest) {
        self.enter(|s, session| s.park(session, client));
    }

    /// Close a connection that `is_idle_in_pool`, which the ACK would otherwise park.
    pub(crate) fn close_idle(self: RefPtr<Self>) {
        self.enter(|s, session| {
            s.conn.goaway_received = true;
            s.maybe_release(session);
        });
    }
}

impl State {
    /// The JS thread can pause a body after the timer was armed. `resume_receive` arms it again.
    pub(crate) fn outlives_timeout(&self) -> bool {
        !self.conn.awaiting_ping_ack && !self.streams.is_empty() && !self.waits_for_origin()
    }

    pub(crate) fn has_headroom(&self) -> bool {
        !self.conn.goaway_received
            && !self.conn.awaiting_ping_ack
            && self.conn.fatal_error.is_none()
            && self.streams.count() < self.conn.remote_max_concurrent_streams as usize
            && self.conn.next_stream_id < MAX_STREAM_ID
    }

    pub(crate) fn matches(
        &self,
        hostname: &[u8],
        port: u16,
        ssl_config: Option<*const ssl_config::SSLConfig>,
        pool_id: u64,
    ) -> bool {
        let mine: Option<*const ssl_config::SSLConfig> = self
            .conn
            .ssl_config
            .as_ref()
            .map(|p| std::ptr::from_ref(p.get()));
        self.conn.port == port
            && self.conn.pool.id == pool_id
            && mine == ssl_config
            && strings::eql_long(&self.conn.hostname, hostname)
    }

    /// Gives `client` back if the session has no room for it. `connect()` then places it elsewhere.
    fn adopt_client(
        &mut self,
        session: &RefPtr<ClientSession>,
        client: InFlightRequest,
    ) -> Result<(), InFlightRequest> {
        // Park instead of attaching when (a) we're inside onData's deliver
        // loop — attach() mustn't mutate `streams` under iteration — or (b)
        // the server's first SETTINGS hasn't arrived yet, so the real
        // MAX_CONCURRENT_STREAMS isn't known and a non-replayable body
        // shouldn't risk a REFUSED_STREAM. The leader bypasses adopt() and
        // attaches directly so the preface still goes out.
        if self.conn.delivering || !self.conn.settings_received {
            self.park(session, client);
            return Ok(());
        }
        // Belt-and-suspenders: callers gate on hasHeadroom(), but a session
        // pulled from the keep-alive pool (HTTPContext.existingSocket) may have
        // remote_max_concurrent_streams == 0 if a mid-connection SETTINGS
        // dropped it.
        if !self.has_headroom() {
            self.maybe_release(session);
            return Err(client);
        }
        self.attach(session, client);
        if self.streams.count() == 0 {
            // The request couldn't be encoded: close the connection instead of parking it.
            self.conn.goaway_received = true;
            self.maybe_release(session);
        }
        Ok(())
    }

    /// Park a coalesced request until the server's SETTINGS arrive.
    fn park(&mut self, session: &RefPtr<ClientSession>, mut client: InFlightRequest) {
        client.carrier = Carrier::H2Parked(session.as_non_null());
        self.conn.pending_attach.push(client);
        self.rearm_timeout();
    }

    /// True when the connection can be parked in the keep-alive pool: no
    /// active streams, no GOAWAY/error, and no leftover bytes that would
    /// confuse the next request.
    fn can_pool(&self) -> bool {
        self.streams.count() == 0
            && !self.conn.goaway_received
            && self.conn.fatal_error.is_none()
            && !self.conn.header_block.is_open()
            && self.read_buffer.is_empty()
            && self.conn.write_buffer.is_empty()
            && self.conn.remote_max_concurrent_streams > 0
            && self.conn.next_stream_id < MAX_STREAM_ID
    }

    /// No request is left: the connection only waits for the ACK of its liveness PING.
    pub(crate) fn is_idle_in_pool(&self, pool_id: u64) -> bool {
        self.conn.pool.id == pool_id
            && self.streams.count() == 0
            && self.conn.pending_attach.is_empty()
    }

    /// Allocate a stream for `client`, serialise its request as HEADERS +
    /// DATA, and flush.
    fn attach(&mut self, session: &RefPtr<ClientSession>, mut client: InFlightRequest) {
        debug_assert!(self.has_headroom());

        let mut stream = Box::new(Stream::new(
            self.conn.next_stream_id,
            SendWindow::new(self.conn.remote_initial_window_size),
        ));
        super::live_streams.fetch_add(1, Ordering::Relaxed);
        self.conn.next_stream_id = self.conn.next_stream_id.saturating_add(2);
        let index = self.streams.count();
        client.carrier = Carrier::H2(session.as_non_null(), index);
        client.flags.protocol = Protocol::Http2;
        client.allow_retry = false;

        if !self.conn.preface_sent {
            encode::write_preface(&mut self.conn);
        }

        // DATA-frame encoding may yield mid-body — compress into the Vec so the
        // bytes stay valid across event-loop ticks.
        if let Err(e) = client.compress_body_into_vec() {
            drop(stream);
            return client.fail(e);
        }
        let mut buffer = RequestBuffer::default();
        let (request, sender) = client.build_request(&mut buffer);
        if let Err(err) = encode::write_request(&mut self.conn, sender, &mut stream, &request) {
            // No RST: the server never saw this stream id, and RST_STREAM on an idle stream is a connection error (RFC 9113 §5.1).
            drop(stream);
            client.fail(err);
            let _ = self.conn.flush();
            return;
        }
        if sender.verbose != HTTPVerboseLevel::None {
            crate::print_request(
                Protocol::Http2,
                &request,
                sender.url.get().href,
                !sender.flags.reject_unauthorized,
                sender.request_body(),
                sender.verbose == HTTPVerboseLevel::Curl,
            );
        }
        client.state.request_stage = if stream.local_closed() {
            HTTPStage::Done
        } else {
            HTTPStage::Body
        };
        client.state.response_stage = HTTPStage::Headers;
        client.trace_socket(self.conn.socket.get(), &mut self.conn.endpoints);
        client.trace_request_stage();
        stream.client = Some(client);
        let _ = self.streams.put(stream.id, stream);

        self.rearm_timeout();
        if let Err(err) = self.pump_send_bodies() {
            self.fail_all(session, err);
            return;
        }

        if let Some(client) = &mut self.streams.values_mut()[index].client
            && client.flags.is_streaming_request_body
        {
            client.send_partial_result();
        }
    }

    /// Unlink the stream from the session map and free it.
    fn remove_stream(&mut self, index: usize) {
        self.streams.swap_remove_at(index);
        if let Some(moved) = self.streams.values_mut().get_mut(index)
            && let Some(client) = &mut moved.client
            && let Carrier::H2(_, moved_index) = &mut client.carrier
        {
            *moved_index = index;
        }
    }

    /// Remove the stream from the session, RST it, and fail its client. The
    /// session and socket stay up for siblings.
    fn detach_with_failure(&mut self, index: usize, err: Error) {
        let s = &mut self.streams.values_mut()[index];
        self.conn.rst_stream(s, ErrorCode::CANCEL);
        let _ = self.conn.flush();
        let client = s.client.take();
        self.remove_stream(index);
        if let Some(c) = client {
            c.fail(err);
        }
    }

    /// Re-arm the shared socket's idle timer based on the aggregate of every
    /// attached client. With multiplexed streams the per-request
    /// `disable_timeout` flag can't drive the socket directly (last writer
    /// would win and a `{timeout:false}` long-poll could be killed by a
    /// sibling re-arming, or strip the safety net from one that wants it),
    /// so the session disarms only when *every* attached client opted out.
    fn rearm_timeout(&mut self) {
        // The socket is shared by every stream on the session, so arm the
        // longest effective idle timeout among them (0 = every client's
        // effective deadline is "none", or no clients are attached).
        let mut want: core::ffi::c_uint = 0;
        let mut any_unbounded = false;
        let mut fold = |eff: core::ffi::c_uint| {
            any_unbounded |= eff == 0;
            want = want.max(eff);
        };
        for s in self.streams.values() {
            if let Some(c) = &s.client {
                fold(c.effective_idle_timeout_seconds());
            }
        }
        for c in &self.conn.pending_attach {
            fold(c.effective_idle_timeout_seconds());
        }
        // A client whose effective deadline is 0 ("no timeout": explicit
        // `{timeout:false}`, or no override under global=0) contributes 0 to
        // the max, so a sibling's short explicit override would arm the
        // shared socket and kill both. Restore the pre-per-request-override
        // lower bound: floor at the global default, or disarm entirely when
        // the global is 0. When every client is unbounded `want` is already 0
        // and the timer stays disarmed.
        if any_unbounded && want != 0 {
            let global = crate::idle_timeout_seconds();
            want = if global == 0 { 0 } else { want.max(global) };
        }
        if !self.waits_for_origin() {
            want = 0;
        }
        self.conn.ping_cap_armed = false;
        if self.conn.awaiting_ping_ack {
            let mut cap = PING_ACK_TIMEOUT_SECONDS;
            let global = crate::idle_timeout_seconds();
            if global != 0 {
                cap = cap.min(global);
            }
            if want == 0 || cap < want {
                want = cap;
                self.conn.ping_cap_armed = true;
            }
        }
        self.conn.socket.get().set_timeout(want);
    }

    /// False while every response waits for its reader or its decoder.
    fn waits_for_origin(&self) -> bool {
        !self.conn.pending_attach.is_empty()
            || self
                .streams
                .values()
                .iter()
                .any(|s| s.client.as_ref().is_some_and(|c| !c.holds_off_receiving()))
    }

    /// New request body bytes (or end-of-body) are available in the request's
    /// ThreadSafeStreamBuffer.
    fn on_request_body(
        &mut self,
        session: &ClientSession,
        index: usize,
        message: WriteMessageType,
    ) {
        {
            let Some(client) = &mut self.streams.values_mut()[index].client else {
                return;
            };
            let HTTPRequestBody::Stream(ref mut st) = client.state.original_request_body else {
                return;
            };
            st.ended = message == WriteMessageType::End;
        }
        if message == WriteMessageType::LengthMismatch {
            self.detach_with_failure(index, Error::RequestBodyLengthMismatch);
            self.rearm_timeout();
            self.maybe_release(session);
            return;
        }
        self.rearm_timeout();
        let stream = &mut self.streams.values_mut()[index];
        encode::drain_send_body(&mut self.conn, stream, usize::MAX);
        if let Err(err) = self.pump_send_bodies() {
            self.fail_all(session, err);
        }
    }

    fn replenish_window(&mut self) {
        if self.conn.recv_window.needs_update() {
            let increment = self.conn.recv_window.take_update();
            self.conn.write_window_update(0, increment);
        }
        for s in self.streams.values_mut() {
            if !s.recv_window.needs_update() || s.remote_closed() {
                continue;
            }
            if s.client.as_ref().is_some_and(|c| c.holds_off_receiving()) {
                continue;
            }
            self.conn
                .write_window_update(s.id, s.recv_window.take_update());
        }
    }
}

impl ClientSession {
    fn drain_pending(self: &RefPtr<Self>) {
        let mut state = self.state.borrow_mut();
        if !state.conn.settings_received || state.conn.pending_attach.is_empty() {
            return;
        }
        let waiters = core::mem::take(&mut state.conn.pending_attach);
        drop(state);
        for client in waiters {
            if let Some(err) = self.state.borrow().conn.fatal_error {
                client.fail(err);
            } else if client.signals.get(signals::Field::Aborted) {
                client.fail(crate::Error::Aborted);
            } else if self.state.borrow().has_headroom() {
                self.state.borrow_mut().attach(self, client);
            } else {
                client.connect();
            }
        }
    }

    /// Parse frames into per-stream state, deliver each ready stream to its
    /// client, then pool or close if no streams remain. Structured "parse all
    /// → deliver all" because delivering may finish the request.
    pub(crate) fn on_data(self: RefPtr<Self>, incoming: &[u8]) {
        let mut state = self.state.borrow_mut();
        let State {
            conn,
            streams,
            read_buffer,
        } = &mut *state;
        conn.last_read = Instant::now();
        let was_awaiting_ping_ack = conn.awaiting_ping_ack;
        conn.stream_progressed = false;
        if read_buffer.is_empty() {
            let consumed = dispatch::parse_frames(conn, streams, incoming);
            if consumed < incoming.len() && conn.fatal_error.is_none() {
                read_buffer.extend_from_slice(&incoming[consumed..]);
            }
        } else {
            read_buffer.extend_from_slice(incoming);
            let consumed = dispatch::parse_frames(conn, streams, read_buffer);
            read_buffer.drain_front(consumed);
        }

        if conn.flush().is_err() {
            conn.fatal_error = Some(crate::Error::WriteFailed);
        }

        if let Some(err) = conn.fatal_error {
            return state.fail_all(&self, err);
        }

        drop(state);
        self.drain_pending();
        state = self.state.borrow_mut();
        // attach()'s flush() can failAll() from inside the loop above; if so the
        // session has already torn down — bail before maybeRelease() double-derefs.
        if state.conn.fatal_error.is_some() {
            return;
        }
        if let Err(err) = state.pump_send_bodies() {
            return state.fail_all(&self, err);
        }

        // Deliver per-stream. Iterate by index because delivery may remove
        // entries (swapRemove keeps earlier indices stable; revisiting the
        // current index after a removal is intentional). `delivering` makes
        // adopt() park retryFromH2/doRedirect re-dispatches in pending_attach
        // so `streams` isn't mutated under this iteration.
        state.conn.delivering = true;
        let mut i: usize = 0;
        let mut rst_any = false;
        while i < state.streams.count() {
            let State { conn, streams, .. } = &mut *state;
            if let Some(redispatch) = conn.deliver_stream(&mut streams.values_mut()[i]) {
                drop(state);
                match redispatch {
                    Redispatch::RetryFromH2(client) => client.retry_from_h2(),
                    Redispatch::RetryOverHttp1(client) => client.retry_over_http1(),
                    Redispatch::FollowRedirect(client) => client.follow_redirect(),
                }
                state = self.state.borrow_mut();
            }
            let State { conn, streams, .. } = &mut *state;
            let s = &mut streams.values_mut()[i];
            if s.client.is_none() {
                // Any detach that leaves the stream open from the server's
                // perspective (we never sent END_STREAM, *or* the server
                // never did and hasn't RST'd) must signal abandonment so the
                // server can release its concurrency slot. rst() is idempotent.
                if s.state != StreamState::Closed {
                    conn.rst_stream(s, ErrorCode::CANCEL);
                    rst_any = true;
                }
                state.remove_stream(i);
            } else {
                i += 1;
            }
        }
        state.conn.delivering = false;
        state.replenish_window();
        if rst_any || state.conn.write_buffer.is_not_empty() {
            let _ = state.conn.flush();
        }
        // PING/SETTINGS-ACK alone don't reset the idle timer; only frames that
        // moved a stream (HEADERS/DATA/WINDOW_UPDATE on an active id) do. The
        // ACK of a liveness PING lifts that PING's cap.
        if state.conn.stream_progressed || was_awaiting_ping_ack != state.conn.awaiting_ping_ack {
            state.rearm_timeout();
        }

        // Retries/redirects that re-dispatched onto this session during the
        // loop are parked in pending_attach; attach them now that iteration
        // is finished.
        if !state.conn.pending_attach.is_empty() {
            drop(state);
            self.drain_pending();
            state = self.state.borrow_mut();
            if state.conn.fatal_error.is_some() {
                return;
            }
            if let Err(err) = state.conn.flush() {
                return state.fail_all(&self, err);
            }
        }

        state.maybe_release(&self);
    }
}

impl State {
    /// Drain and flush until backpressure or nothing is left: a full flush raises no onWritable.
    fn pump_send_bodies(&mut self) -> Result<(), Error> {
        loop {
            let more = encode::drain_send_bodies(&mut self.conn, &mut self.streams);
            let backpressured = self.conn.flush()?;
            if !more || backpressured {
                return Ok(());
            }
        }
    }

    fn handle_writable(&mut self, session: &RefPtr<ClientSession>) {
        if let Err(err) = self.pump_send_bodies() {
            return self.fail_all(session, err);
        }
        self.reap_aborted();
        self.rearm_timeout();
        self.maybe_release(session);
    }

    /// Called while the socket is parked in the pool with no clients; answers
    /// PING/SETTINGS, records GOAWAY, discards anything stream-addressed.
    /// Returns whether the session can stay pooled.
    pub(crate) fn on_idle_data(&mut self, incoming: &[u8]) -> bool {
        self.read_buffer.extend_from_slice(incoming);
        let consumed = dispatch::parse_frames(&mut self.conn, &mut self.streams, &self.read_buffer);
        let tail = self.read_buffer.len() - consumed;
        if tail > 0 && consumed > 0 {
            self.read_buffer.copy_within(consumed.., 0);
        }
        self.read_buffer.truncate(tail);
        if self.conn.flush().is_err() {
            self.conn.fatal_error = Some(crate::Error::WriteFailed);
        }
        self.can_pool()
    }

    /// Tear the session down once its socket is gone (or, via `fail_all`,
    /// about to be closed): leave the registry, fail every parked and attached
    /// request. Runs exactly once per session: the socket is dead afterwards,
    /// so no further socket event reaches it, and every `fail_all` caller
    /// returns straight away.
    fn fail_streams(&mut self, session: &ClientSession, err: Error) {
        let registry_ref = NewHTTPContext::unregister_h2(self.conn.socket.get(), session);
        debug_assert!(registry_ref.is_some(), "h2 session torn down twice");
        for client in core::mem::take(&mut self.conn.pending_attach) {
            client.fail(err);
        }
        for stream in self.streams.values_mut() {
            if let Some(c) = stream.client.take() {
                c.fail(err);
            }
        }
        // `on_data`'s deliver loop holds an index across the callback that re-entered here.
        if !self.conn.delivering {
            self.streams.clear_retaining_capacity();
        }
    }

    fn fail_all(&mut self, session: &ClientSession, err: Error) {
        self.conn.fatal_error = Some(self.conn.fatal_error.unwrap_or(err));
        // RFC 9113 §5.4.1: an endpoint that encounters a connection error
        // SHOULD first send GOAWAY. Best-effort only; the socket may already
        // be dead.
        if !self.conn.socket.get().is_closed_or_has_error() {
            let mut goaway = [0u8; 8];
            goaway[0..4].copy_from_slice(&0u32.to_be_bytes());
            goaway[4..8].copy_from_slice(&dispatch::error_code_for(err).0.to_be_bytes());
            self.conn.write_frame(FrameType::GoAway, 0, 0, &goaway);
            let _ = self.conn.flush();
        }
        NewHTTPContext::<true>::mark_socket_as_dead(self.conn.socket.get());
        self.fail_streams(session, err);
        self.conn.socket.get().close(bun_uws::CloseKind::Failure);
    }

    /// One request was aborted; its siblings continue. See [`Self::probe_liveness`].
    fn after_abort(&mut self, session: &ClientSession, silent_since: Instant) {
        self.probe_liveness(silent_since);
        self.rearm_timeout();
        self.maybe_release(session);
    }

    /// Send a PING after an abort on a silent connection: the caller may have
    /// given up on one that died with no FIN or RST to say so, which later
    /// requests would otherwise keep joining.
    fn probe_liveness(&mut self, silent_since: Instant) {
        if self.conn.awaiting_ping_ack || silent_since.elapsed() < LIVENESS_GRACE {
            return;
        }
        if self.conn.liveness_ping_spent {
            // Another PING could trip that limit: take no new stream, as after a GOAWAY.
            self.conn.goaway_received = true;
            return;
        }
        self.conn.liveness_ping_spent = true;
        self.conn.write_frame(FrameType::Ping, 0, 0, &[0; 8]);
        self.conn.awaiting_ping_ack = self.conn.flush().is_ok();
    }

    fn reap_aborted(&mut self) {
        let mut i: usize = 0;
        while i < self.streams.count() {
            let stream = &self.streams.values()[i];
            let aborted = match &stream.client {
                Some(c) => c.signals.get(signals::Field::Aborted),
                None => {
                    i += 1;
                    continue;
                }
            };
            if aborted {
                self.detach_with_failure(i, crate::Error::Aborted);
            } else {
                i += 1;
            }
        }
    }

    /// Once the last request is gone, leave the registry and either park the
    /// connection in the keep-alive pool (which takes over the registry's ref)
    /// or close it and give that ref up. A connection that could be parked
    /// first waits for the ACK of its liveness PING.
    fn maybe_release(&mut self, session: &ClientSession) {
        if self.streams.count() > 0 || !self.conn.pending_attach.is_empty() {
            return;
        }
        if self.conn.awaiting_ping_ack && self.can_pool() {
            return;
        }
        // Idempotent: a session is released exactly once. The registry index is
        // the sentinel — `registerH2` re-arms it on keep-alive resume, and any
        // path that has already unregistered (abort, a
        // `fail_all` earlier in the same entry point) leaves it at maxInt so a
        // second caller can't close the socket or give up the ref twice.
        let registry_ref = NewHTTPContext::unregister_h2(self.conn.socket.get(), session);
        if registry_ref.is_none() {
            return;
        }
        if self.can_pool() && !self.conn.socket.get().is_closed_or_has_error() {
            // Pool stores the live *ClientSession so a later fetch can resume
            // the multiplexed connection; the registry's ref moves to it.
            NewHTTPContext::release_socket(
                self.conn.socket.get(),
                self.conn.did_have_handshaking_error,
                self.conn.verification,
                &self.conn.hostname,
                self.conn.port,
                self.conn.ssl_config.as_ref(),
                None,
                b"",
                0,
                0,
                registry_ref,
                b"",
                self.conn.pool,
                None,
            );
        } else {
            NewHTTPContext::<true>::close_socket(self.conn.socket.get());
        }
    }
}

impl Conn {
    pub(crate) fn rst_stream(&mut self, stream: &mut Stream, code: ErrorCode) {
        if stream.rst_done || stream.state == StreamState::Closed {
            return;
        }
        stream.rst_done = true;
        stream.state = StreamState::Closed;
        let value: [u8; 4] = code.0.to_be_bytes();
        self.write_frame(FrameType::RstStream, 0, stream.id, &value);
    }

    #[inline]
    pub(crate) fn queue(&mut self, bytes: &[u8]) {
        let _ = self.write_buffer.write(bytes);
    }

    pub(crate) fn write_frame(
        &mut self,
        frame_type: FrameType,
        flags: u8,
        stream_id: u32,
        payload: &[u8],
    ) {
        self.queue(&FrameHeader::new(frame_type, flags, stream_id, payload.len()).to_bytes());
        self.queue(payload);
    }

    pub(crate) fn write_window_update(&mut self, stream_id: u32, increment: u31) {
        let bytes = increment.to_be_bytes();
        self.write_frame(FrameType::WindowUpdate, 0, stream_id, &bytes);
    }

    pub(crate) fn flush(&mut self) -> Result<bool, Error> {
        let pending = self.write_buffer.slice();
        if pending.is_empty() {
            return Ok(false);
        }
        let len = pending.len();
        let mut total: usize = 0;
        while total < len {
            let wrote = self.socket.get().write(&pending[total..]);
            if wrote < 0 {
                return Err(crate::Error::WriteFailed);
            }
            let n = wrote as usize;
            total += n;
            if n == 0 {
                break;
            }
        }
        self.write_buffer.wrote(total);
        if self.write_buffer.is_empty() {
            self.write_buffer.reset();
            return Ok(false);
        }
        Ok(true)
    }

    /// Deliver any ready headers/body/error on `stream` to its client.
    /// Leaves `stream.client` empty when the stream is finished and should be removed.
    fn deliver_stream(&mut self, stream: &mut Stream) -> Option<Redispatch> {
        let mut client = stream.client.take()?;

        if client.signals.get(signals::Field::Aborted) {
            self.rst_stream(stream, ErrorCode::CANCEL);
            let _ = self.flush();
            client.fail(crate::Error::Aborted);
            return None;
        }

        if let Some(err) = stream.fatal_error {
            if stream.http1_required && stream.status_code == 0 && client.can_retry_over_http1() {
                return Some(Redispatch::RetryOverHttp1(client));
            }
            // Only transparently retry when the server refused the stream
            // before producing any of it (REFUSED_STREAM after HEADERS would
            // be a server bug, but retrying then re-streams a body prefix
            // into a Response that JS already holds — silent corruption).
            if err == crate::Error::HTTP2RefusedStream
                && stream.status_code == 0
                && client.h2_retries < crate::MAX_H2_RETRIES
                && matches!(
                    client.state.original_request_body,
                    HTTPRequestBody::Bytes(_)
                )
            {
                return Some(Redispatch::RetryFromH2(client));
            }
            client.fail(err);
            return None;
        }

        if stream.status_code == 0 {
            stream.client = Some(client);
            return None;
        }
        let head = core::mem::take(&mut stream.headers_ready).then(|| {
            Response::from_fields(
                stream.status_code,
                core::mem::take(&mut stream.decoded_headers),
            )
        });
        let progress =
            client.receive_from_stream(head, &stream.body_buffer, stream.remote_closed());
        stream.body_buffer.clear();
        // `on_data` resets a stream that the server still has open.
        match progress {
            Ok(StreamProgress::Open) => stream.client = Some(client),
            Ok(StreamProgress::Complete) => client.deliver(),
            Ok(StreamProgress::Redirect) => return Some(Redispatch::FollowRedirect(client)),
            Err(err) => client.fail(err),
        }
        None
    }
}

impl Drop for ClientSession {
    fn drop(&mut self) {
        super::live_sessions.fetch_sub(1, Ordering::Relaxed);
        debug_assert!(self.registry_index.get() == u32::MAX);
    }
}
