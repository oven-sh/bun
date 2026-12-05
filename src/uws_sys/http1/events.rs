use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::ptr;
use core::sync::atomic::Ordering;

use bun_boringssl_sys::{SSL_SENT_SHUTDOWN, SSL_get_shutdown};
use bun_http_types::Method::Method;
use bun_http_types::h2::frame::CONNECTION_PREFACE;
use bun_http1::request::{self, Outcome, Request, RequestError, RequestParser};

use super::{Connection, Input, OnWritable, Parked, Pause, node};
use crate::app::{BUN_DEFAULT_MAX_HTTP_HEADER_SIZE, ConnectionChange, Context, Http2};
use crate::idle_timeout::MIN_BYTES_PER_SECOND;
use crate::response::State;
use crate::socket_group::VTable;
use crate::{CloseCode, us_bun_verify_error_t, us_socket_t, uws_res};

const HANDSHAKE_TIMEOUT: u32 = 10;
/// After a parse error whose 'clientError' listener has kept the socket.
const NODE_PARSE_ERROR_TIMEOUT: u8 = 10;
/// `LIBUS_RECV_BUFFER_LENGTH`
const MAX_PARKED_LEN: usize = 512 * 1024;
/// Next to those of `RequestError`.
const INVALID_EOF: u8 = 8;

pub(crate) static TCP: VTable<uws_res> = vtable::<false, false>();
pub(crate) static TLS: VTable<uws_res> = vtable::<true, false>();
pub(crate) static NODE_TCP: VTable<uws_res> = vtable::<false, true>();
pub(crate) static NODE_TLS: VTable<uws_res> = vtable::<true, true>();

const fn vtable<const SSL: bool, const IS_NODE: bool>() -> VTable<uws_res> {
    VTable {
        on_open: Some(on_open::<IS_NODE>),
        on_data: Some(on_data::<IS_NODE>),
        on_fd: None,
        on_writable: Some(on_writable::<IS_NODE>),
        on_close: Some(on_close::<IS_NODE>),
        on_timeout: Some(on_timeout),
        on_end: Some(if IS_NODE { on_node_end } else { on_end }),
        on_connect_error: None,
        on_connecting_error: None,
        on_handshake: if SSL {
            Some(on_handshake::<IS_NODE>)
        } else {
            None
        },
    }
}

extern "C" fn on_open<const IS_NODE: bool>(
    res: &uws_res,
    _: c_int,
    _: *mut u8,
    _: c_int,
) -> *mut us_socket_t {
    let socket = res.raw().as_mut_ptr();
    let max_head_len = BUN_DEFAULT_MAX_HTTP_HEADER_SIZE.load(Ordering::Relaxed);
    let connection = Connection::new(IS_NODE, max_head_len);
    // SAFETY: the listener was given its size.
    unsafe { ptr::write(res.raw().ext_ptr(), connection) };
    let (connection, context) = (res.connection(), res.context());
    connection.idle_timeout.set(context.idle_timeout.get());
    res.raw().set_timeout(match (res.is_ssl(), IS_NODE) {
        (false, _) => context.idle_timeout.get().into(),
        (true, false) => HANDSHAKE_TIMEOUT,
        // Its socket has `handshakeTimeout`.
        (true, true) => 0,
    });
    if IS_NODE {
        connection.request_start_ms.set(node::now_ms());
    }
    // What holds the reads never drains after a hangup.
    res.raw().set_hangup_closes_unsent(true);
    // The end event decides whether to go on writing.
    res.raw().set_allows_half_open(true);
    context.report(ConnectionChange::Accepted);
    if !res.is_ssl() {
        connection.is_open.set(true);
        connection.is_idle.set(IS_NODE);
    }
    if IS_NODE && let Some((on_accept, user_data)) = context.on_accept.get() {
        on_accept(user_data, res.raw());
    }
    socket
}

extern "C" fn on_handshake<const IS_NODE: bool>(
    res: &uws_res,
    success: c_int,
    error: us_bun_verify_error_t,
    _: *mut c_void,
) {
    if res.is_closed() {
        return;
    }
    let (connection, context) = (res.connection(), res.context());
    let report = || {
        if IS_NODE {
            node::on_handshake(res, success, error);
        }
    };
    // The session has failed, and the close follows.
    if connection.is_open.get() {
        return report();
    }
    if res.raw().rejects_unauthorized() && (success == 0 || error.error_no != 0) {
        report();
        if !res.is_closed() {
            res.raw().close_now();
        }
        return;
    }
    res.reset_timeout();
    connection.is_open.set(true);
    connection.is_idle.set(IS_NODE);
    // Last: a listener can close the server, which closes the idle connections.
    report();
    if let Some(http2) = context.http2.get()
        && !res.is_closed()
        && res.raw().has_negotiated_http2()
    {
        http2.app.adopt(res, context, 0, b"");
    }
}

extern "C" fn on_close<const IS_NODE: bool>(
    res: &uws_res,
    code: c_int,
    _: *mut c_void,
) -> *mut us_socket_t {
    let socket = res.raw().as_mut_ptr();
    let connection = res.connection();
    res.socket().uncork_without_sending();

    let has_endless_body = match IS_NODE {
        true => connection.has(State::HTTP_NODE_LEAVE_AFTER_BODY),
        // The abort handler ends it, once there is one.
        false => connection.is_tunnel() && connection.on_aborted.get().is_none(),
    };
    if has_endless_body {
        res.end_request_body();
    }
    res.report_gone();
    if IS_NODE {
        // The codes above ours are errors of a read.
        let has_failed = code > CloseCode::fast_shutdown as c_int;
        node::on_closed(res, if has_failed { code } else { 0 });
    }
    res.abort_request();

    // A handler that writes corks again.
    res.socket().uncork_without_sending();
    res.socket().clear_buffer();
    connection.clear_response_handlers();
    connection.free_buffers();
    socket
}

extern "C" fn on_data<const IS_NODE: bool>(
    res: &uws_res,
    data: *mut u8,
    len: c_int,
) -> *mut us_socket_t {
    // SAFETY: the loop lends what it read for the call.
    let data = unsafe { core::slice::from_raw_parts_mut(data, len as usize) };
    res.read::<IS_NODE>(Input::Lent(data));
    res.raw().as_mut_ptr()
}

/// A read whose handlers are on the stack.
pub(crate) struct Read {
    res: *const uws_res,
    outer: *const Read,
    is_held: Cell<bool>,
}

impl Read {
    /// So that no read overtakes the rest of an earlier one. SAFETY: `read` is `LoopData::reading`.
    #[cold]
    pub(crate) unsafe fn hold_all(mut read: *const Self) {
        // SAFETY: `uws_res::read` unlinks it before it returns.
        while let Some(this) = unsafe { read.as_ref() }
            && !this.is_held.replace(true)
        {
            uws_res::opaque_ref(this.res).hold_reads();
            read = this.outer;
        }
    }
}

struct Reader<'a, const IS_NODE: bool> {
    res: &'a uws_res,
    context: &'a Context,
    end_of_read: *const u8,
}

impl<const IS_NODE: bool> request::Connection for Reader<'_, IS_NODE> {
    fn parser(&mut self) -> &mut RequestParser {
        // SAFETY: an upgrade ends the read, and no handler runs while this is borrowed.
        unsafe { &mut *self.res.connection().http.assume_init_ref().parser.get() }
    }

    fn on_request(self, request: &Request<'_>) -> Option<Self> {
        (self.res.on_request::<IS_NODE>(self.context, request)).then_some(self)
    }

    fn on_body(mut self, data: &[u8], is_last: bool) -> Option<Self> {
        let connection = self.res.connection();
        if !IS_NODE
            && is_last
            && connection.has(State::HTTP_ONLY_REQUEST)
            && !data.is_empty()
            && data.as_ptr_range().end == self.end_of_read
        {
            connection.mark(State::HTTP_PEER_SENT_ALL);
        }
        if !self.res.on_body::<IS_NODE>(data, is_last) {
            return None;
        }
        if !IS_NODE && is_last {
            self.parser().parks_next_request = connection.parks_next_request();
        }
        Some(self)
    }
}

extern "C" fn on_writable<const IS_NODE: bool>(res: &uws_res) -> *mut us_socket_t {
    let socket = res.raw().as_mut_ptr();
    let connection = res.connection();
    let has_received_fin = || connection.has(State::HTTP_NODE_RECEIVED_FIN);

    if res.get_buffered_amount() != 0 {
        let sent = res.socket().flush();
        if res.get_buffered_amount() != 0 {
            if sent == 0 && has_received_fin() && res.raw().stalled_write_means_peer_gone() {
                res.close();
            } else {
                res.reset_timeout();
            }
            return socket;
        }
    }
    if IS_NODE {
        node::on_drain(res);
        if res.is_closed_or_upgraded() {
            return socket;
        }
    }
    if let Some(on_writable) = connection.on_writable.get() {
        res.raw().set_timeout(0);
        let offset = connection.offset.get();
        let has_succeeded = res.call_on_writable(on_writable);
        if res.is_closed_or_upgraded() {
            return socket;
        }
        // A file never moves the offset.
        if !IS_NODE
            && has_received_fin()
            && connection.has_all(State::HTTP_RESPONSE_PENDING | State::HTTP_END_CALLED)
            && connection.offset.get() == offset
            && res.has_fully_drained()
            && res.raw().stalled_write_means_peer_gone()
        {
            res.close();
            return socket;
        }
        if !has_succeeded {
            return socket;
        }
    }

    res.socket().flush();
    if IS_NODE {
        res.end_flood_pause_if_drained();
    }
    if connection.closes_after_response() && res.has_fully_drained() {
        let has_written_all = IS_NODE && connection.on_writable.get().is_none();
        if has_written_all
            && connection.has(State::HTTP_NODE_SHUTDOWN_AFTER_DRAIN)
            && !res.raw().is_shutdown()
        {
            node::half_close_after_drain(res);
            return socket;
        }
        let gives_up_response = (IS_NODE && connection.has(State::HTTP_NODE_CLOSE_AFTER_DRAIN))
            || (has_written_all && has_received_fin() && !res.context().allows_half_open.get());
        if gives_up_response || res.has_responded() {
            res.close_after_last_byte();
            return socket;
        }
    }
    res.reset_timeout();
    if !IS_NODE && connection.has(State::HTTP_HAS_PARKED_BYTES) {
        res.replay_parked_bytes();
    }
    socket
}

extern "C" fn on_end(res: &uws_res) -> *mut us_socket_t {
    let connection = res.connection();
    // A body that is still being produced is aborted.
    let has_more_to_send = match res.has_responded() {
        true => !res.has_fully_drained(),
        false => !connection.is_response_undetermined(),
    };
    if has_more_to_send {
        connection.mark(State::HTTP_NODE_RECEIVED_FIN);
    } else if res.is_close_delimited_and_unfinished() {
        res.close_over_unfinished_response();
    } else {
        res.socket().uncork_without_sending();
        match res.has_responded() {
            true => res.close(),
            false => res.close_truncated(),
        }
    }
    res.raw().as_mut_ptr()
}

extern "C" fn on_node_end(res: &uws_res) -> *mut us_socket_t {
    let socket = res.raw().as_mut_ptr();
    let (connection, context) = (res.connection(), res.context());
    let leaves_after_body = connection.has(State::HTTP_NODE_LEAVE_AFTER_BODY);
    // The owner of such a socket decides when to end it.
    if leaves_after_body || connection.has(State::HTTP_NODE_PARSER_DETACHED) {
        connection.mark(State::HTTP_NODE_PEER_ENDED);
        node::on_peer_ended(res);
        if leaves_after_body && !res.is_closed_or_upgraded() {
            connection.unmark(State::HTTP_NODE_LEAVE_AFTER_BODY);
            res.end_request_body();
            if !res.is_closed_or_upgraded() {
                node::on_upgrade_body_ended(res);
            }
        }
        return socket;
    }
    let mut is_finished_by_listener = false;
    // After a shutdown, it is how TLS reports the answer to our close_notify.
    if !res.raw().is_shutdown() {
        connection.mark(State::HTTP_NODE_PEER_ENDED);
        is_finished_by_listener = node::on_peer_ended(res);
        if res.is_closed_or_upgraded() {
            return socket;
        }
    }
    if !is_finished_by_listener && res.finish_parsing() {
        context.report_client_error(res.raw(), INVALID_EOF, b"");
    }
    if res.is_closed_or_upgraded() {
        return socket;
    }
    if !res.has_fully_drained()
        || connection.on_writable.get().is_some()
        || (context.allows_half_open.get() && connection.owes_response())
    {
        connection.mark(State::HTTP_NODE_RECEIVED_FIN);
    } else {
        res.socket().uncork_without_sending();
        res.close();
    }
    socket
}

extern "C" fn on_timeout(res: &uws_res) -> *mut us_socket_t {
    let socket = res.raw().as_mut_ptr();
    let connection = res.connection();
    if (connection.idle_timer).rearm_if_peer_still_reads(res.raw(), connection.idle_timeout.get()) {
        return socket;
    }
    if let Some(on_timeout) = connection.on_timeout.get() {
        on_timeout(res, connection.user_data.get());
        if res.is_closed_or_upgraded() {
            return socket;
        }
    }
    res.uncork();
    if res.has_responded() && res.has_fully_drained() {
        res.raw().close_now();
    } else {
        res.close_over_unfinished_response();
    }
    socket
}

impl uws_res {
    fn read<const IS_NODE: bool>(&self, input: Input<'_>) {
        let connection = self.connection();
        // The loop drains a paused socket ahead of the close for a reset.
        if connection.pauses.get().contains(Pause::NESTED_TICK) {
            return;
        }
        let reading = &self.socket().loop_data().reading;
        let read = Read {
            res: self,
            outer: reading.get(),
            is_held: Cell::new(false),
        };
        reading.set(&raw const read);
        self.parse::<IS_NODE>(input);
        reading.set(read.outer);
        if read.is_held.get() && !self.is_closed_or_upgraded() {
            self.release_reads();
        }
    }

    fn parse<const IS_NODE: bool>(&self, mut input: Input<'_>) {
        let (connection, context) = (self.connection(), self.context());
        if IS_NODE {
            let len = input.bytes().len() as u64;
            connection.bytes_read.update(|bytes_read| bytes_read + len);
            // The kernel can still hold the end of the response, and a timeout that closes under these bytes resets it.
            if connection
                .has_all(State::HTTP_NODE_SHUTDOWN_AFTER_DRAIN | State::HTTP_NODE_HALF_CLOSED)
            {
                node::on_unheard_read(self);
                if self.is_closed_or_upgraded() {
                    return;
                }
            }
        }
        if self.raw().is_shutdown()
            && !(IS_NODE
                && (connection.has(State::HTTP_NODE_PARSER_DETACHED)
                    || connection.reads_body_after_shutdown()))
        {
            return;
        }

        if !IS_NODE
            && let Some(http2) = context.http2.get()
            && let Some(held_len) = connection.preface_len.get()
        {
            if !self.is_http1(context, http2, held_len.into(), input.bytes()) {
                return;
            }
            if held_len != 0 {
                let bytes = [&CONNECTION_PREFACE[..held_len.into()], input.bytes()].concat();
                input = Input::Owned(Parked { bytes, start: 0 });
            }
        }
        let data = input.bytes();

        if IS_NODE {
            if connection.has(State::HTTP_NODE_RAW_READS) {
                node::on_raw_read(self, data);
                if self.is_closed_or_upgraded() {
                    return;
                }
            }
            if connection.has(State::HTTP_NODE_PARSING_STOPPED) {
                // Like llhttp, for each read that a 'clientError' listener lets through.
                if let Some(error) = connection.parse_error.get()
                    && !connection.has(State::HTTP_NODE_PARSER_DETACHED)
                {
                    context.report_client_error(self.raw(), error as u8, data);
                }
                return;
            }
        } else {
            connection.unmark(State::HTTP_PEER_SENT_ALL);
        }
        if connection.is_draining_before_close() && !connection.is_tunnel() {
            return;
        }

        self.socket().cork();
        let was_parsing = connection.is_parsing.replace(true);
        let was_idle = connection.is_idle.replace(false);
        let mut reader = Reader::<IS_NODE> {
            res: self,
            context,
            end_of_read: data.as_ptr_range().end,
        };
        if !IS_NODE {
            request::Connection::parser(&mut reader).parks_next_request =
                connection.parks_next_request();
        }
        let outcome = request::read::<IS_NODE>(reader, data, &context.request_options.get());
        connection.is_parsing.set(was_parsing);

        if let Outcome::Failed(error) = outcome {
            return self.on_parse_error::<IS_NODE>(context, error, data);
        }
        let is_http = !self.is_closed_or_upgraded();
        if IS_NODE && is_http && connection.has(State::HTTP_NODE_CLOSE_AFTER_MESSAGE) {
            self.close_destroyed();
            return self.uncork();
        }
        match outcome {
            Outcome::Consumed if is_http => self.after_read::<IS_NODE>(was_idle, 0),
            Outcome::Parked { consumed } if !IS_NODE && is_http => {
                self.after_read::<IS_NODE>(was_idle, connection.park(input, consumed));
            }
            // Frames that did not wait for the 101.
            Outcome::Stopped { consumed } if !is_http && consumed < data.len() => {
                self.uncork();
                if !connection.is_rest_of_read_taken.get() && !self.has_ended() {
                    // SAFETY: it is open, and this is the rest of its read.
                    unsafe { self.raw().dispatch_data(&mut data[consumed..]) };
                }
            }
            _ => self.uncork(),
        }
    }

    /// RFC 9113 §3.3. False if `data` is taken care of.
    #[cold]
    fn is_http1(&self, context: &Context, http2: &Http2, held_len: usize, data: &[u8]) -> bool {
        let expected = &CONNECTION_PREFACE[held_len..];
        let len = data.len().min(expected.len());
        if !self.is_ssl() && data[..len] == expected[..len] {
            match held_len + len {
                4.. => http2.app.adopt(self, context, held_len, data),
                len => self.connection().preface_len.set(Some(len as u8)),
            }
            return false;
        }
        self.connection().preface_len.set(None);
        if !http2.allows_http1 {
            self.raw().write(b"HTTP/1.1 505 HTTP Version Not Supported\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
            self.raw().shutdown();
            self.raw().close(CloseCode::normal);
        }
        http2.allows_http1
    }

    /// A TLS write that the kernel refused shuts down too. Like Node, `node:https` still handles the read.
    fn is_shut_down_by_owner<const IS_NODE: bool>(&self) -> bool {
        if !self.raw().is_shutdown() {
            return false;
        }
        if IS_NODE
            && self.is_ssl()
            && self.raw().rejected_send_error() != 0
            && let Some(ssl) = self.raw().get_native_handle()
        {
            // SAFETY: the `SSL` of an open socket.
            return SSL_get_shutdown(unsafe { &*ssl.cast() }) & SSL_SENT_SHUTDOWN != 0;
        }
        true
    }

    /// RFC 9112 §9.6. Returns false, for the read is over.
    #[cold]
    fn stop_behind_closing_response(&self) -> bool {
        self.uncork();
        self.close_if_done();
        false
    }

    /// False if the read is over.
    fn on_request<const IS_NODE: bool>(&self, context: &Context, request: &Request<'_>) -> bool {
        let connection = self.connection();
        if IS_NODE {
            if connection.is_draining_before_close() {
                return self.stop_behind_closing_response();
            }
            // TLS holds the FIN back behind what it has not sent.
            if connection.has(State::HTTP_NODE_HALF_CLOSED) && !self.raw().is_shutdown() {
                connection.mark(State::HTTP_NODE_PARSING_STOPPED);
                connection.request_start_ms.set(0);
                connection.is_idle.set(!connection.owes_response());
                return self.stop_behind_closing_response();
            }
        }
        self.timeout(context.idle_timeout.get());

        let mut owes_response = !self.has_responded();
        if IS_NODE {
            if connection.has(State::HTTP_NODE_PARSING_STOPPED) {
                return false;
            }
            if connection.request_start_ms.get() == 0 {
                connection.request_start_ms.set(node::now_ms());
            }
            connection.has_complete_head.set(true);
            // A response that has ended keeps the connection until it has heard that all is sent.
            let is_writing = connection.on_writable.get().is_some();
            owes_response |= is_writing || connection.queued_responses.get() != 0;
            if is_writing || self.get_buffered_amount() != 0 {
                self.pause_reads(Pause::FLOOD);
            }
        }
        if !owes_response {
            self.begin_response_to::<IS_NODE>(context, request);
        } else if IS_NODE {
            connection.queued_responses.update(|count| count + 1);
            connection.is_idle.set(false);
        } else {
            debug_assert!(false, "the parser parks it");
            self.close();
            return false;
        }

        // The response to an earlier request of this read may have uncorked.
        if !IS_NODE {
            self.socket().cork();
        }
        let path = match request.path() {
            // `CONNECT ?x`. A 404 would not wait for the responses ahead of it.
            b"" if IS_NODE => b"/",
            path => path,
        };
        let answers_expect = context.answers_expect.get();
        match Method::find_uppercase(request.method()) {
            Some(method) => {
                if !(context.routes).dispatch(self, (method, path), request, answers_expect) {
                    self.refuse(b"404 Not Found");
                }
            }
            None => self.refuse(b"501 Not Implemented"),
        }
        if self.is_closed_or_upgraded()
            || (self.is_shut_down_by_owner::<IS_NODE>()
                && !(IS_NODE && connection.reads_body_after_shutdown()))
        {
            return false;
        }
        if !self.has_responded() {
            let node_socket = connection.socket.node_socket.get();
            assert!(connection.on_aborted.get().is_some() || !node_socket.is_null());
            if connection.on_data.get().is_some() {
                self.reset_timeout();
            }
        } else if !IS_NODE && self.should_close_connection() {
            return self.stop_behind_closing_response();
        }
        true
    }

    fn begin_response_to<const IS_NODE: bool>(&self, context: &Context, request: &Request<'_>) {
        let connection = self.connection();
        let mut state = connection.state_for_request(request.is_http_1_0());
        let content_length = request.content_length();
        if content_length.is_some_and(|len| len > context.max_request_body_size.get()) {
            state |= State::HTTP_REQUEST_BODY_TOO_LARGE;
        }
        if !IS_NODE {
            let (is_tunnel, is_last) =
                connection.with_parser(|parser| (parser.is_tunnel, parser.is_closing));
            // There is no tunnel to give what follows to, and a stopped server takes no more.
            if is_tunnel || connection.has(State::HTTP_CLOSE_WHEN_IDLE) {
                state |= State::HTTP_CONNECTION_CLOSE;
            }
            if is_last && !is_tunnel && !connection.has(State::HTTP_STATUS_CALLED) {
                state |= State::HTTP_ONLY_REQUEST;
                if !request.has_transfer_encoding()
                    && request.after_head().len() as u64 == content_length.unwrap_or(0)
                {
                    state |= State::HTTP_PEER_SENT_ALL;
                }
            }
        }
        connection.begin_response(state);
        connection.body_budget.set(u64::MAX);
    }

    /// False if the read is over.
    fn on_body<const IS_NODE: bool>(&self, data: &[u8], is_last: bool) -> bool {
        let connection = self.connection();
        let mut leaves = false;
        if IS_NODE && is_last {
            connection.end_request();
            leaves = connection.has(State::HTTP_NODE_LEAVE_AFTER_BODY);
            if leaves {
                connection.unmark(State::HTTP_NODE_LEAVE_AFTER_BODY);
            } else if !connection.owes_response() {
                connection.is_idle.set(true);
            }
        }

        if let Some(on_data) = connection.on_data.get() {
            let Some(budget) = connection.body_budget.get().checked_sub(data.len() as u64) else {
                self.refuse_request_body();
                return !self.is_closed() && self.stop_behind_closing_response();
            };
            connection.body_budget.set(budget);
            if !is_last {
                let mut received = connection.received_since_timeout.get() + data.len() as u32;
                if received >= MIN_BYTES_PER_SECOND * u32::from(connection.idle_timeout.get()) {
                    self.reset_timeout();
                    received = 0;
                }
                connection.received_since_timeout.set(received);
            } else if !IS_NODE && self.raw().has_blocked_write() {
                self.reset_timeout();
            } else {
                self.raw().set_timeout(0);
            }
            on_data(self, data, is_last, connection.user_data.get());
            if self.is_closed_or_upgraded() {
                return false;
            }
            let is_shut_down = self.is_shut_down_by_owner::<IS_NODE>();
            if is_last && (IS_NODE || !is_shut_down) {
                connection.on_data.set(None);
            }
            if is_shut_down && !(IS_NODE && connection.reads_body_after_shutdown()) {
                return false;
            }
        }

        if !IS_NODE {
            return !connection.is_draining_before_close() || self.stop_behind_closing_response();
        }
        if is_last && connection.has(State::HTTP_NODE_CLOSE_AFTER_MESSAGE) {
            return false;
        }
        // A socket that is shut down stays, with its parser detached.
        !(leaves && node::on_upgrade_body_ended(self))
    }

    pub(super) fn end_request_body(&self) {
        let connection = self.connection();
        if let Some(on_data) = connection.on_data.get() {
            on_data(self, b"", true, connection.user_data.get());
            connection.on_data.set(None);
        }
    }

    #[cold]
    fn on_parse_error<const IS_NODE: bool>(
        &self,
        context: &Context,
        error: RequestError,
        data: &[u8],
    ) {
        let connection = self.connection();
        // It decides what to answer and when to close.
        if IS_NODE && context.on_client_error.get().is_some() {
            connection.mark(State::HTTP_NODE_PARSING_STOPPED);
            connection.parse_error.set(Some(error));
            context.report_client_error(self.raw(), error as u8, data);
            if !self.is_closed_or_upgraded() {
                node::on_parse_failed(self);
            }
            if self.is_closed_or_upgraded() {
                return self.uncork();
            }
            if connection.has(State::HTTP_NODE_CLOSE_AFTER_MESSAGE) {
                return self.close_destroyed();
            }
            // No request can follow, so nothing else closes it.
            if !connection.owes_response() {
                self.timeout(NODE_PARSE_ERROR_TIMEOUT);
            }
            self.uncork();
            if !self.raw().is_shutdown() {
                self.close_if_done();
            }
            return;
        }
        self.uncork();
        // What the socket does not take at once is lost.
        self.raw().write(error.response());
        if self.is_ssl()
            && (connection.has_all(State::HTTP_STATUS_CALLED | State::HTTP_RESPONSE_PENDING)
                || self.get_buffered_amount() != 0)
        {
            self.close_truncated();
        } else {
            self.close_after_last_byte();
        }
        if IS_NODE && !self.is_closed() && connection.has(State::HTTP_NODE_CLOSE_AFTER_MESSAGE) {
            self.close_destroyed();
        }
        self.uncork();
    }

    fn after_read<const IS_NODE: bool>(&self, was_idle: bool, parked_len: usize) {
        let connection = self.connection();
        if IS_NODE && connection.has(State::HTTP_NODE_NOTIFY_READ_PARSED) {
            connection.unmark(State::HTTP_NODE_NOTIFY_READ_PARSED);
            node::on_read_parsed(self);
            if self.is_closed_or_upgraded() {
                return self.uncork();
            }
        }
        if IS_NODE && connection.has_partial_head() {
            if connection.request_start_ms.get() == 0 {
                connection.request_start_ms.set(node::now_ms());
                connection.has_complete_head.set(false);
            }
            node::on_unheard_read(self);
            if self.is_closed_or_upgraded() {
                return self.uncork();
            }
        }
        // Empty lines are no request.
        if was_idle && !connection.owes_response() && !connection.is_receiving_request() {
            connection.is_idle.set(true);
        }
        self.uncork_and_reset_timeout();
        if !IS_NODE && parked_len != 0 {
            // Below that it reads on, so that the peer's FIN aborts the pending response.
            if parked_len >= MAX_PARKED_LEN {
                // Nothing would end a pause behind a response that may never come.
                if connection.is_response_undetermined() {
                    return self.close_over_unfinished_response();
                }
                self.pause_reads(Pause::PARKED_BYTES);
            }
            if self.has_responded() {
                self.raw().request_writable();
            }
        }
        self.close_if_done();
    }

    /// With nothing of the response ahead on the stack.
    #[cold]
    fn replay_parked_bytes(&self) {
        let connection = self.connection();
        if self.has_ended() || !self.has_responded() || !self.has_fully_drained() {
            return;
        }
        self.resume_reads(Pause::PARKED_BYTES);
        let has_peer_ended = connection.has(State::HTTP_NODE_RECEIVED_FIN);
        self.read::<false>(Input::Owned(connection.take_parked()));
        // It can be less than a head.
        if !self.is_closed_or_upgraded() && connection.has(State::HTTP_CLOSE_WHEN_IDLE) {
            self.close_when_idle();
        }
        if has_peer_ended && !self.is_closed() {
            // SAFETY: both were just checked. These requests, or the WebSocket that one became, have not heard of it.
            unsafe { self.raw().dispatch_end() };
        }
    }

    /// If it ticks the loop, it is not called again.
    fn call_on_writable(&self, on_writable: OnWritable) -> bool {
        let connection = self.connection();
        let placeholder: OnWritable = |_, _, _| true;
        connection.on_writable.set(Some(placeholder));
        let user_data = connection.writable_user_data.get();
        let has_succeeded = on_writable(self, connection.offset.get(), user_data);
        if (connection.on_writable.get()).is_some_and(|it| ptr::fn_addr_eq(it, placeholder)) {
            connection.on_writable.set(Some(on_writable));
        }
        has_succeeded
    }

    /// The flag goes first: TLS defers a close for what it holds back, and a second close would drop that.
    fn close_destroyed(&self) {
        (self.connection()).unmark(State::HTTP_NODE_CLOSE_AFTER_MESSAGE);
        self.connection().mark(State::HTTP_NODE_PARSING_STOPPED);
        self.raw().close(CloseCode::fast_shutdown);
    }
}
