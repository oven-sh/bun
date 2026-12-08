//! What only `node:http` needs, and what JSNodeHTTPServerSocket.cpp and HttpResponse.h call.

use core::ffi::{c_int, c_void};
use core::mem::take;
use core::ptr::{self, NonNull};

use bun_core::ffi::slice;
use bun_core::{Timespec, TimespecMockMode};
use bun_http_types::ResponseField;
use bun_http1::queue::Queue;

use super::{Connection, Pause};
use crate::async_socket::AsyncSocket;
use crate::response::State;
use crate::{SocketKind, UnownedSocket, us_bun_verify_error_t, uws_res};

unsafe extern "C" {
    safe fn Bun__NodeHTTPServerSocket__onClose(
        this: NonNull<c_void>,
        read_error: c_int,
        has_peer_ended: bool,
    );
    safe fn Bun__NodeHTTPServerSocket__onDrain(this: NonNull<c_void>);
    fn Bun__NodeHTTPServerSocket__onRawRead(this: NonNull<c_void>, data: *const u8, len: c_int);
    safe fn Bun__NodeHTTPServerSocket__onReadParsed(this: NonNull<c_void>);
    safe fn Bun__NodeHTTPServerSocket__onParseFailed(this: NonNull<c_void>);
    safe fn Bun__NodeHTTPServerSocket__onUnheardRead(this: NonNull<c_void>);
    fn Bun__NodeHTTPServerSocket__onUpgradeBodyEnded(
        this: NonNull<c_void>,
        head: *const u8,
        len: usize,
    );
    safe fn Bun__NodeHTTPServerSocket__onHandshake(
        this: NonNull<c_void>,
        success: c_int,
        error: us_bun_verify_error_t,
    );
    safe fn Bun__NodeHTTPServerSocket__onPeerEnded(this: NonNull<c_void>) -> bool;
    safe fn Bun__NodeHTTPServerSocket__halfCloseAfterDrain(this: NonNull<c_void>);
    safe fn Bun__NodeHTTPSocket__onWebSocketClosed(
        handle: NonNull<c_void>,
        ssl: bool,
        has_sent_everything: bool,
    );
}

pub(super) fn node_socket(res: &uws_res) -> Option<NonNull<c_void>> {
    debug_assert!(!res.connection().is_vacated.get());
    NonNull::new(res.connection().socket.node_socket.get())
}

pub(super) fn now_ms() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ms_unsigned()
}

pub(super) fn on_closed(res: &uws_res, read_error: c_int) {
    if let Some(this) = node_socket(res) {
        let has_peer_ended = res.connection().has(State::HTTP_NODE_PEER_ENDED);
        Bun__NodeHTTPServerSocket__onClose(this, read_error, has_peer_ended);
    }
}

pub(super) fn on_drain(res: &uws_res) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__onDrain(this);
    }
}

pub(super) fn on_raw_read(res: &uws_res, data: &[u8]) {
    if let Some(this) = node_socket(res) {
        // SAFETY: it reads that many bytes, during the call.
        unsafe { Bun__NodeHTTPServerSocket__onRawRead(this, data.as_ptr(), data.len() as c_int) };
    }
}

pub(super) fn on_read_parsed(res: &uws_res) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__onReadParsed(this);
    }
}

pub(super) fn on_parse_failed(res: &uws_res) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__onParseFailed(this);
    }
}

/// It ended inside a head, or came behind our FIN.
pub(super) fn on_unheard_read(res: &uws_res) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__onUnheardRead(this);
    }
}

/// `head` followed the body in the read.
pub(super) fn on_upgrade_body_ended(res: &uws_res, head: &[u8]) {
    if let Some(this) = node_socket(res) {
        // SAFETY: it reads that many bytes, during the call.
        unsafe { Bun__NodeHTTPServerSocket__onUpgradeBodyEnded(this, head.as_ptr(), head.len()) };
    }
}

pub(super) fn on_handshake(res: &uws_res, success: c_int, error: us_bun_verify_error_t) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__onHandshake(this, success, error);
    }
}

/// True if the 'end' listener of the socket calls `finish_parsing`.
pub(super) fn on_peer_ended(res: &uws_res) -> bool {
    node_socket(res).is_some_and(Bun__NodeHTTPServerSocket__onPeerEnded)
}

/// What `socket.end()` waited for is sent.
pub(super) fn half_close_after_drain(res: &uws_res) {
    if let Some(this) = node_socket(res) {
        Bun__NodeHTTPServerSocket__halfCloseAfterDrain(this);
    }
}

/// See `WebSocketUpgradeContext::adopt`.
pub(crate) fn on_web_socket_closed(socket: &AsyncSocket) {
    if let Some(handle) = NonNull::new(socket.data().node_socket.get()) {
        let has_sent_everything =
            socket.has_fully_drained() && !socket.raw().has_dropped_ssl_spill();
        let is_ssl = socket.raw().kind() == SocketKind::UwsWsTls;
        Bun__NodeHTTPSocket__onWebSocketClosed(handle, is_ssl, has_sent_everything);
    }
}

impl Connection {
    pub(super) fn end_request(&self) {
        self.request_start_ms.set(0);
        self.has_complete_head.set(false);
        self.has_reported_request_timeout.set(false);
    }

    /// Not the body of an upgrade, behind which the socket leaves.
    pub(super) fn reads_body_after_shutdown(&self) -> bool {
        self.has(State::HTTP_NODE_HALF_CLOSED)
            && !self.has(State::HTTP_NODE_LEAVE_AFTER_BODY)
            && self.on_data.get().is_some()
    }
}

/// What a connection leaves to the next owner of its socket.
pub struct Leftovers<'a> {
    pub socket: UnownedSocket<'a>,
    pub unsent: Queue,
    pub bytes_read: u64,
    /// For reasons that were those of the connection.
    pub is_paused: bool,
}

impl uws_res {
    /// Defers the close to the end of the message that is being read. False: the caller closes now.
    pub(crate) fn close_after_message_if_parsing(&self, drop_corked: bool) -> bool {
        let connection = self.connection();
        if !connection.is_parsing.get() || connection.is_tunnel() {
            return false;
        }
        connection.mark(State::HTTP_NODE_CLOSE_AFTER_MESSAGE);
        if drop_corked {
            self.socket().uncork_without_sending();
        }
        true
    }

    /// False if it is not being read.
    pub fn notify_when_read_parsed(&self) -> bool {
        let notifies = !self.is_closed() && self.connection().is_parsing.get();
        if notifies {
            self.connection().mark(State::HTTP_NODE_NOTIFY_READ_PARSED);
        }
        notifies
    }

    /// It does not read and has nothing to send, so it does not keep the loop alive.
    pub fn park(&self) {
        if !self.is_closed() {
            self.set_parked(true);
        }
    }

    pub fn bytes_read(&self) -> u64 {
        self.connection().bytes_read.get()
    }

    /// `fields` are lines that end with CRLF.
    pub fn set_trailers(&self, fields: &[u8]) {
        let last_chunk = [&b"0\r\n"[..], fields, b"\r\n"].concat();
        self.connection().http().last_chunk.set(last_chunk.into());
        (self.connection()).mark(State::HTTP_NODE_HAS_RESPONSE_TRAILERS);
    }

    /// All of it is corked or sent. True if something is still unsent.
    pub fn finish_corked_response(&self, body_len: usize) -> bool {
        let connection = self.connection();
        connection.mark(State::HTTP_END_CALLED);
        connection.offset.update(|offset| offset + body_len as u64);
        self.reset_timeout();
        self.complete();
        !self.is_closed() && !self.has_fully_drained()
    }

    /// SAFETY: it is open and not corked, and the caller gives the socket its next owner at once.
    pub unsafe fn leave_http(&self, is_rest_of_read_taken: bool) -> Leftovers<'_> {
        let connection = self.connection();
        connection.is_rest_of_read_taken.set(is_rest_of_read_taken);
        let is_paused = !connection.pauses.get().is_empty();
        self.leave();
        connection.socket.node_socket.set(ptr::null_mut());
        Leftovers {
            // SAFETY: that was the place of the ref.
            socket: unsafe { UnownedSocket::new(self.raw()) },
            unsent: self.socket().take_buffer(),
            bytes_read: connection.bytes_read.get(),
            is_paused,
        }
    }

    /// Node's `parser.finish()`. True if the input has ended inside a message.
    pub(super) fn finish_parsing(&self) -> bool {
        let connection = self.connection();
        if connection.has(State::HTTP_NODE_PARSING_STOPPED) {
            return false;
        }
        if connection.with_parser(|parser| take(&mut parser.is_body_until_eof)) {
            connection.end_request();
            if connection.on_data.get().is_some() {
                self.raw().set_timeout(0);
                self.end_request_body();
                if self.is_closed_or_upgraded() {
                    return false;
                }
            }
        }
        let is_truncated = connection.is_receiving_request();
        if is_truncated {
            connection.mark(State::HTTP_NODE_PARSING_STOPPED);
        }
        is_truncated
    }

    /// However many responses wait, like Node's `socketOnDrain`.
    pub(super) fn end_flood_pause_if_drained(&self) {
        if self.get_buffered_amount() == 0 {
            self.resume_reads(Pause::FLOOD);
        }
    }
}

/// True if the close has to wait.
#[unsafe(no_mangle)]
extern "C" fn uws_res_prepare_destroy(res: &uws_res) -> bool {
    // Node has handed what `res.write()` got to the kernel by now.
    if res.state().is_http_write_called()
        && !res.state().is_http_end_called()
        && !res.raw().is_shutdown()
    {
        res.uncork();
    }
    !res.is_closed() && res.close_after_message_if_parsing(false)
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_set_reads_paused(res: &uws_res, is_paused: bool) {
    match is_paused {
        true => res.pause_reads(Pause::SOCKET),
        false => res.resume_reads(Pause::SOCKET),
    }
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_set_raw_reads(res: &uws_res, is_enabled: bool) {
    match is_enabled {
        true => res.connection().mark(State::HTTP_NODE_RAW_READS),
        false => res.connection().unmark(State::HTTP_NODE_RAW_READS),
    }
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_leave_after_body(res: &uws_res) {
    // The body is that of the request, not of the socket.
    res.connection().unmark(State::HTTP_NODE_RAW_READS);
    res.connection().mark(State::HTTP_NODE_LEAVE_AFTER_BODY);
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_stop_parsing(res: &uws_res) {
    res.connection().mark(State::HTTP_NODE_PARSING_STOPPED);
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_detach_parser(res: &uws_res, is_rest_of_read_taken: bool) {
    let connection = res.connection();
    connection.with_parser(|parser| parser.is_tunnel |= is_rest_of_read_taken);
    connection.mark(
        State::HTTP_NODE_PARSING_STOPPED
            | State::HTTP_NODE_RAW_READS
            | State::HTTP_NODE_PARSER_DETACHED,
    );
    res.resume_reads(Pause::BODY | Pause::PARKED_BYTES | Pause::FLOOD);
}

/// False if the caller shuts down now.
#[unsafe(no_mangle)]
extern "C" fn uws_res_defer_shutdown(res: &uws_res) -> bool {
    let defers = res.get_buffered_amount() != 0;
    res.connection().mark(match defers {
        true => State::HTTP_CONNECTION_CLOSE | State::HTTP_NODE_SHUTDOWN_AFTER_DRAIN,
        false => State::HTTP_NODE_HALF_CLOSED,
    });
    defers
}

/// False if the caller closes now.
#[unsafe(no_mangle)]
extern "C" fn uws_res_close_behind_deferred_shutdown(res: &uws_res) -> bool {
    let connection = res.connection();
    if !connection.has(State::HTTP_NODE_SHUTDOWN_AFTER_DRAIN) || !res.has_fully_drained() {
        return false;
    }
    if connection.has(State::HTTP_NODE_HALF_CLOSED) {
        // The last writable event is over.
        return res.raw().close_waits_for_ssl_spill();
    }
    connection.unmark(State::HTTP_NODE_SHUTDOWN_AFTER_DRAIN);
    connection.mark(State::HTTP_NODE_CLOSE_AFTER_DRAIN);
    true
}

/// True if the peer has ended too.
#[unsafe(no_mangle)]
extern "C" fn uws_res_mark_half_closed(res: &uws_res) -> bool {
    res.connection().mark(State::HTTP_NODE_HALF_CLOSED);
    res.connection().has(State::HTTP_NODE_PEER_ENDED)
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_half_close(res: &uws_res) {
    // Without it, macOS 26 does not report the peer's close. The end of a pause does the same.
    let cycles_reads = cfg!(any(target_os = "macos", target_os = "freebsd"))
        && !res.connection().pauses.get().contains(Pause::SOCKET);
    if cycles_reads {
        res.pause_reads(Pause::SOCKET);
    }
    res.raw().shutdown();
    // No writable event follows.
    if !res.is_closed() {
        res.end_flood_pause_if_drained();
    }
    // Not before the shutdown, whose EV_EOF comes with the one-shot EVFILT_WRITE.
    if cycles_reads && !res.is_closed() {
        res.resume_reads(Pause::SOCKET);
    }
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_close_if_idle(res: &uws_res) -> bool {
    res.close_if_idle(false)
}

/// True once for each request. A timeout of 0 is none.
#[unsafe(no_mangle)]
extern "C" fn uws_res_is_request_timed_out(res: &uws_res, head_ms: u64, request_ms: u64) -> bool {
    let connection = res.connection();
    let start = connection.request_start_ms.get();
    if start == 0
        || connection.has(State::HTTP_NODE_PARSER_DETACHED)
        || connection.has_reported_request_timeout.get()
    {
        return false;
    }
    let elapsed = now_ms().saturating_sub(start);
    let has_expired = (head_ms != 0 && !connection.has_complete_head.get() && elapsed > head_ms)
        || (request_ms != 0 && elapsed > request_ms);
    connection.has_reported_request_timeout.set(has_expired);
    has_expired
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_finish_parsing(res: &uws_res) -> bool {
    res.finish_parsing()
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_notify_when_read_parsed(res: &uws_res) -> bool {
    res.notify_when_read_parsed()
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_unpark_if_bytes_are_unsent(res: &uws_res) {
    if !res.has_fully_drained() {
        res.set_parked(false);
    }
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_state_for_request(res: &uws_res, is_http_1_0: bool) -> State {
    res.connection().state_for_request(is_http_1_0)
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_start_queued_response(res: &uws_res, for_request: State) {
    let connection = res.connection();
    connection.begin_response(for_request);
    connection.queued_responses.update(|count| count - 1);
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_uncork(res: &uws_res) {
    res.uncork();
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_cork_unless_buffered(res: &uws_res) {
    if res.get_buffered_amount() == 0 {
        res.socket().cork();
    }
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_buffered_amount(res: &uws_res) -> u64 {
    res.get_buffered_amount()
}

#[unsafe(no_mangle)]
extern "C" fn uws_res_has_fully_drained(res: &uws_res) -> bool {
    res.has_fully_drained()
}

/// SAFETY: `data` has `len` bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_res_write_raw(res: &uws_res, data: *const u8, len: usize) {
    // SAFETY: forwarded.
    res.socket().write(unsafe { slice(data, len) });
}

/// SAFETY: `key` and `value` have that many bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_res_write_header(
    res: &uws_res,
    key: *const u8,
    key_len: usize,
    value: *const u8,
    value_len: usize,
) {
    // SAFETY: forwarded.
    unsafe { res.write_header(slice(key, key_len), slice(value, value_len)) }
}

/// SAFETY: `name` and `value` have that many bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_classify_response_field(
    name: *const u8,
    name_len: usize,
    value: *const u8,
    value_len: usize,
) -> ResponseField {
    // SAFETY: forwarded.
    unsafe { ResponseField::new(slice(name, name_len), slice(value, value_len)) }
}

/// Null if `len` bytes cannot be corked. SAFETY: the caller fills them before it uses a socket.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_res_reserve_in_cork(res: &uws_res, len: usize) -> *mut u8 {
    let reserve = |corked: &mut Vec<u8>| {
        let room = corked.spare_capacity_mut().as_mut_ptr().cast();
        // SAFETY: there is room for them, and nothing reads them before the caller has filled them.
        unsafe { corked.set_len(corked.len() + len) };
        room
    };
    res.socket()
        .append_to_cork(len, reserve)
        .unwrap_or_default()
}
