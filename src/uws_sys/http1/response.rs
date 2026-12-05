use core::ffi::c_void;
use core::ptr;

use bun_core::fmt::{ItoaBuf, itoa};
use bun_core::strings;
use bun_http_types::ResponseField;
use bun_http1::request::RequestParser;

use super::{OnData, OnEvent, OnWritable, Pause};
use crate::app::ConnectionChange;
use crate::async_socket::{MAX_CORKED_WRITE_LEN, Rest, Written};
use crate::idle_timeout::seconds_after_stop;
use crate::response::{State, WriteResult};
use crate::{CloseCode, QueuedInput, uws_res};

/// It fits TCP's initial window, so that a reset finds nothing unsent.
const MAX_LEN_WITHOUT_LINGERING: u64 = 8 * 1024;

#[derive(Clone, Copy)]
enum BodyLen {
    Known(u64),
    Unknown,
    /// The caller has written the fields that would frame it.
    NotSent,
}

fn has_close(connection: &[u8]) -> bool {
    strings::split(connection, b",")
        .any(|option| strings::trim(option, b" \t").eq_ignore_ascii_case(b"close"))
}

fn chunk_head(out: &mut [u8; 10], mut len: u32) -> &[u8] {
    let (digits, line_end) = out.split_at_mut(8);
    line_end.copy_from_slice(b"\r\n");
    let mut start = digits.len();
    for digit in digits.iter_mut().rev() {
        *digit = b"0123456789abcdef"[len as usize & 15];
        start -= 1;
        len >>= 4;
        if len == 0 {
            break;
        }
    }
    &out[start..]
}

impl uws_res {
    pub(crate) fn state(&self) -> State {
        self.connection().state.get()
    }

    pub(crate) fn has_responded(&self) -> bool {
        !self.state().is_response_pending()
    }

    pub fn should_close_connection(&self) -> bool {
        self.state().is_http_connection_close()
    }

    /// Valid after the close callback: uSockets frees a closed socket only when the outermost tick ends.
    pub(crate) fn is_closed(&self) -> bool {
        self.raw().is_closed()
    }

    /// The socket is closed or already sent its FIN / close_notify.
    pub(crate) fn has_ended(&self) -> bool {
        self.is_closed() || self.raw().is_shutdown()
    }

    pub(crate) fn is_connect_request(&self) -> bool {
        self.connection().is_tunnel()
    }

    pub(crate) fn take_request_trailers(&self) -> Vec<u8> {
        if self.is_closed_or_upgraded() {
            return Vec::new();
        }
        self.connection().with_parser(RequestParser::take_trailers)
    }

    pub fn timeout(&self, seconds: u8) {
        self.connection().idle_timeout.set(seconds);
        self.raw().set_timeout(seconds.into());
    }

    pub(crate) fn reset_timeout(&self) {
        let connection = self.connection();
        (connection.idle_timer).arm(self.raw(), connection.idle_timeout.get());
    }

    pub(crate) fn pause(&self) {
        if !self.is_closed() {
            self.pause_reads(Pause::BODY);
        }
    }

    pub(crate) fn resume(&self) {
        if !self.is_closed() {
            self.resume_reads(Pause::BODY);
        }
    }

    pub(crate) fn is_paused(&self) -> bool {
        !self.is_closed()
            && (self.connection().pauses.get()).intersects(Pause::BODY | Pause::SOCKET)
    }

    /// The idle timeout goes on: nothing else ends a blocked write.
    pub(super) fn pause_reads(&self, reason: Pause) {
        let connection = self.connection();
        // The others hold back more HTTP.
        if !reason.contains(Pause::SOCKET) && connection.has(State::HTTP_NODE_PARSER_DETACHED) {
            return;
        }
        if connection.pauses.get().is_empty() {
            self.raw().pause();
        }
        connection.pauses.update(|pauses| pauses | reason);
    }

    pub(super) fn resume_reads(&self, reasons: Pause) {
        let connection = self.connection();
        if !connection.pauses.get().intersects(reasons) {
            return;
        }
        let rest = connection.pauses.get() - reasons;
        connection.pauses.set(rest);
        if !Pause::NESTED_TICK.contains(rest) {
            return;
        }
        if rest.is_empty() {
            self.raw().resume();
        }
        self.reset_timeout();
        self.set_parked(false);
    }

    /// The timeout and the writes stay as they are.
    pub(super) fn hold_reads(&self) {
        let connection = self.connection();
        if !self.is_closed_or_upgraded() && !connection.has(State::HTTP_NODE_PARSER_DETACHED) {
            self.raw().hold_reads();
            connection
                .pauses
                .update(|pauses| pauses | Pause::NESTED_TICK);
        }
    }

    pub(super) fn release_reads(&self) {
        let pauses = &self.connection().pauses;
        pauses.update(|pauses| pauses - Pause::NESTED_TICK);
        if pauses.get().is_empty() {
            self.raw().release_reads();
        }
    }

    pub(super) fn set_parked(&self, is_parked: bool) {
        let connection = self.connection();
        if connection.is_counted.get() && connection.is_parked.replace(is_parked) != is_parked {
            self.context().report(match is_parked {
                true => ConnectionChange::Parked,
                false => ConnectionChange::Unparked,
            });
        }
    }

    pub(crate) fn is_corked(&self) -> bool {
        self.socket().is_corked()
    }

    pub(crate) fn uncork(&self) {
        self.socket().uncork();
    }

    /// Sends what the cork buffer holds for this socket. The socket stays corked.
    pub fn send_corked(&self) {
        self.socket().send_corked();
    }

    /// Marks the response in flight as one that user JavaScript produces. It is sent when it completes.
    pub fn send_when_complete(&self) {
        self.connection().mark(State::HTTP_SEND_WHEN_COMPLETE);
    }

    /// Run `f` while the response is corked.
    pub(crate) fn corked<F: FnOnce()>(&self, f: F) {
        self.socket().keeping_closed_sockets(|| {
            let was_corked = self.is_corked();
            self.socket().cork();
            f();
            // Else it was sent, or a WebSocket has the socket.
            if !was_corked && self.is_corked() {
                self.uncork_and_close_if_done();
            }
        });
    }

    pub(crate) fn run_corked_with_type<U>(&self, handler: fn(&U), data: &U) {
        self.corked(|| handler(data));
    }

    fn uncork_and_close_if_done(&self) {
        self.uncork_and_reset_timeout();
        self.close_if_done();
    }

    pub(super) fn uncork_and_reset_timeout(&self) {
        let written = self.socket().uncork();
        if written.len != 0 || written.has_backpressure {
            self.reset_timeout();
        }
    }

    pub(crate) fn get_buffered_amount(&self) -> u64 {
        self.socket().buffered_amount() as u64
    }

    /// `get_buffered_amount() == 0` and, for TLS, no ciphertext batch tail left in userspace.
    pub(crate) fn has_fully_drained(&self) -> bool {
        self.socket().has_fully_drained()
    }

    /// For a body that does not go through `write`. The wait counts as a blocked write.
    pub(crate) fn request_writable(&self) {
        self.raw().request_writable();
        self.reset_timeout();
    }

    /// It may go on after the peer's FIN.
    pub(crate) fn mark_fixed_length_file_body(&self) {
        self.connection().mark(State::HTTP_FIXED_LENGTH_FILE_BODY);
    }

    /// RFC 9110 §10.1.1
    pub(super) fn answer_expect(&self) {
        if self.state().is_request_body_too_large() {
            // The client may send the body or skip it.
            self.mark_close(true);
        } else {
            self.write_informational(b"HTTP/1.1 100 Continue\r\n\r\n");
        }
    }

    pub(crate) fn write_informational(&self, data: &[u8]) {
        self.socket().write(data);
    }

    #[inline]
    pub fn write_status(&self, status: &[u8]) {
        if !self.connection().has(State::HTTP_STATUS_CALLED) {
            self.write_status_line(status);
        }
    }

    fn write_status_line(&self, status: &[u8]) {
        let connection = self.connection();
        // RFC 9110 §8.6
        if let [b'1', _, _] | [b'1', _, _, b' ', ..] | b"204" | [b'2', b'0', b'4', b' ', ..] =
            status
        {
            connection.mark(State::HTTP_BODY_NONE | State::HTTP_FRAMING_DECIDED);
        }
        connection.mark(State::HTTP_STATUS_CALLED);
        self.socket().write_all([b"HTTP/1.1 ", status, b"\r\n"]);
    }

    pub fn write_header(&self, key: &[u8], value: &[u8]) {
        self.write_status(b"200 OK");
        let connection = self.connection();
        match ResponseField::new(key, value) {
            ResponseField::Other | ResponseField::HopByHop => {}
            ResponseField::Date => connection.mark(State::HTTP_WROTE_DATE_HEADER),
            ResponseField::Connection => {
                if !connection.has(State::HTTP_WROTE_CONNECTION_HEADER) && has_close(value) {
                    connection.mark(State::HTTP_CONNECTION_CLOSE);
                }
                connection.mark(State::HTTP_WROTE_CONNECTION_HEADER);
            }
            // `Bun.serve()` frames what it sends, whatever the handler says.
            _ if !connection.is_node.get() => return,
            ResponseField::ContentLength => {
                connection.mark(State::HTTP_WROTE_CONTENT_LENGTH_HEADER);
            }
            ResponseField::TransferEncoding => {
                connection.mark(State::HTTP_WROTE_TRANSFER_ENCODING_HEADER);
            }
        }
        let len = (key.len() + value.len()) as u32;
        (connection.fields_len).update(|fields_len| fields_len.wrapping_add(len));
        self.write_field(key, value);
    }

    /// `Content-Length` frames the body.
    pub fn write_header_int(&self, key: &[u8], value: u64) {
        self.write_status(b"200 OK");
        if key.eq_ignore_ascii_case(b"content-length") {
            if self.connection().framing() == State::HTTP_BODY_NONE {
                return;
            }
            (self.connection()).mark(State::HTTP_WROTE_CONTENT_LENGTH_HEADER);
        }
        self.write_field(key, itoa(&mut ItoaBuf::new(), value));
    }

    fn write_field(&self, name: &[u8], value: &[u8]) {
        self.socket().write_all([name, b": ", value, b"\r\n"]);
    }

    fn is_head_open(&self) -> bool {
        !(self.connection()).has(State::HTTP_WRITE_CALLED | State::HTTP_END_CALLED)
    }

    fn is_chunked(&self) -> bool {
        self.connection().framing() == State::HTTP_BODY_CHUNKED
    }

    /// Only a reset tells the client. Node sends the FIN.
    pub(crate) fn is_close_delimited_and_unfinished(&self) -> bool {
        self.connection().framing() == State::HTTP_BODY_UNTIL_CLOSE
            && !(self.has_responded() && self.has_fully_drained())
            && !self.connection().is_node.get()
    }

    /// Before the head ends, or it cannot say so.
    fn mark_close(&self, close_connection: bool) {
        if close_connection && !self.connection().has(State::HTTP_END_CALLED) {
            self.connection().mark(State::HTTP_CONNECTION_CLOSE);
        }
    }

    fn end_head(&self, body_len: BodyLen) {
        self.write_status(b"200 OK");
        let (socket, connection) = (self.socket(), self.connection());
        let (mut content_length, mut adds_transfer_encoding) = (None, false);
        if !connection.has(State::HTTP_FRAMING_DECIDED) {
            let is_http_1_0 = connection.has(State::HTTP_ANCIENT_REQUEST);
            let has_transfer_encoding = connection.has(State::HTTP_WROTE_TRANSFER_ENCODING_HEADER);
            let has_trailers = connection.has(State::HTTP_NODE_HAS_RESPONSE_TRAILERS);
            let framing = match body_len {
                BodyLen::NotSent => State::HTTP_BODY_NONE,
                _ if connection.has(State::HTTP_WROTE_CONTENT_LENGTH_HEADER) => State::empty(),
                BodyLen::Known(len) if !has_transfer_encoding && (is_http_1_0 || !has_trailers) => {
                    content_length = Some(len);
                    State::empty()
                }
                _ if is_http_1_0 => State::HTTP_BODY_UNTIL_CLOSE,
                _ => {
                    adds_transfer_encoding = !has_transfer_encoding;
                    State::HTTP_BODY_CHUNKED
                }
            };
            connection.mark(framing | State::HTTP_FRAMING_DECIDED);
        }
        if connection.framing() == State::HTTP_BODY_UNTIL_CLOSE {
            connection.mark(State::HTTP_CONNECTION_CLOSE);
        }

        if !connection.has(State::HTTP_WROTE_DATE_HEADER) {
            self.write_field(b"Date", &socket.loop_data().date.get());
            connection.mark(State::HTTP_WROTE_DATE_HEADER);
        }
        if adds_transfer_encoding {
            self.write_field(b"Transfer-Encoding", b"chunked");
        }
        // RFC 9112 §9.6
        if connection.has(State::HTTP_CONNECTION_CLOSE)
            && !connection.has(State::HTTP_WROTE_CONNECTION_HEADER)
        {
            self.write_field(b"Connection", b"close");
            connection.mark(State::HTTP_WROTE_CONNECTION_HEADER);
        }
        if let Some(len) = content_length {
            let mut digits = ItoaBuf::new();
            socket.write_all([b"Content-Length: ", itoa(&mut digits, len), b"\r\n\r\n"]);
        } else {
            socket.write(b"\r\n");
        }
    }

    pub(crate) fn end_head_of_upgrade(&self) {
        self.end_head(BodyLen::NotSent);
    }

    fn start_body(&self) {
        if self.is_head_open() {
            self.end_head(BodyLen::Unknown);
            self.connection().mark(State::HTTP_WRITE_CALLED);
        }
    }

    pub(crate) fn flush_headers(&self, flush_immediately: bool) {
        self.start_body();
        if flush_immediately {
            self.uncork();
        }
    }

    pub(crate) fn commit_head(&self) {
        let has_begun = State::HTTP_STATUS_CALLED | State::HTTP_RESPONSE_PENDING;
        if self.connection().has_all(has_begun) && self.is_head_open() {
            self.corked(|| self.start_body());
        }
    }

    /// If `sendfile` is refused, the rest goes through `write`.
    pub(crate) fn prepare_for_sendfile(&self) {
        self.flush_headers(true);
    }

    pub(crate) fn write(&self, data: &[u8]) -> WriteResult {
        if (1..MAX_CORKED_WRITE_LEN).contains(&data.len()) {
            self.socket().cork();
        }
        let written = self.write_body(data, b"\r\n");
        match written.has_backpressure {
            true => WriteResult::Backpressure(written.len),
            false => WriteResult::WantMore(written.len),
        }
    }

    fn write_body(&self, data: &[u8], after_chunk: &[u8]) -> Written {
        self.write_status(b"200 OK");
        let mut total = Written {
            len: 0,
            has_backpressure: false,
        };
        let mut chunks = data.chunks(u32::MAX as usize);
        while let Some(chunk) = chunks.next() {
            self.start_body();
            let mut head = [0; 10];
            let (head, tail) = match (self.is_chunked(), chunks.len()) {
                (false, _) => (&b""[..], &b""[..]),
                (true, 0) => (chunk_head(&mut head, chunk.len() as u32), after_chunk),
                (true, _) => (chunk_head(&mut head, chunk.len() as u32), &b"\r\n"[..]),
            };
            let written = self.socket().write_framed(head, chunk, tail, Rest::Buffer);
            self.reset_timeout();
            total.len += written.len;
            total.has_backpressure |= written.has_backpressure;
        }
        total
    }

    /// Returns how much was taken. The caller keeps the rest, for a call that `is_first` is false in.
    pub(crate) fn try_write_body(&self, data: &[u8], is_first: bool) -> usize {
        if is_first {
            self.start_body();
        }
        let is_chunked = self.is_chunked();
        let mut head = [0; 10];
        let head = match is_first && is_chunked {
            true => chunk_head(&mut head, data.len() as u32),
            false => b"",
        };
        let tail: &[u8] = if is_chunked { b"\r\n" } else { b"" };
        let written = (self.socket()).write_framed(head, data, tail, Rest::LeaveToCaller);
        self.reset_timeout();
        written.len
    }

    /// Buffers what `try_write_body` did not take.
    pub(crate) fn spill_body(&self, data: &[u8]) {
        if !data.is_empty() {
            self.socket().write(data);
        }
        if self.is_chunked() {
            self.socket().write(b"\r\n");
        }
    }

    pub fn end(&self, data: &[u8], close_connection: bool) {
        self.connection().clear_response_handlers();
        self.finish(data, 0, Rest::Buffer, close_connection);
    }

    /// It closes, for nothing reads the body of the request.
    #[cold]
    pub(super) fn refuse(&self, status: &[u8]) {
        self.write_status(status);
        self.finish(b"", 0, Rest::Buffer, true);
    }

    pub(crate) fn try_end(&self, data: &[u8], total: usize, close_connection: bool) -> bool {
        let is_written = self.finish(data, total as u64, Rest::LeaveToCaller, close_connection);
        if is_written {
            self.connection().clear_response_handlers();
        }
        is_written
    }

    pub(crate) fn end_stream(&self, close_connection: bool) {
        self.connection().clear_response_handlers();
        self.mark_close(close_connection);
        self.start_body();
        self.finish(b"", 0, Rest::Buffer, close_connection);
    }

    /// The caller may go on using the response: it does not close the socket.
    pub fn end_without_body(&self, close_connection: bool) {
        self.end_with_head(BodyLen::NotSent, close_connection);
    }

    pub(crate) fn end_head_of_stream(&self, close_connection: bool) {
        self.end_with_head(BodyLen::Unknown, close_connection);
    }

    fn end_with_head(&self, body_len: BodyLen, close_connection: bool) {
        if close_connection {
            self.connection().mark(State::HTTP_CONNECTION_CLOSE);
        }
        if self.is_head_open() {
            self.end_head(body_len);
        }
        self.end_silently();
    }

    pub(crate) fn end_send_file(&self, write_offset: u64, close_connection: bool) {
        self.connection().offset.set(write_offset);
        if close_connection {
            self.connection().mark(State::HTTP_CONNECTION_CLOSE);
        }
        self.end_silently();
    }

    pub(crate) fn abandon(&self) {
        self.connection().mark(State::HTTP_CONNECTION_CLOSE);
        self.end_silently();
    }

    fn end_silently(&self) {
        self.connection().mark(State::HTTP_END_CALLED);
        self.end_response();
        self.reset_timeout();
    }

    pub(crate) fn accept_request_body(&self) -> bool {
        if self.state().is_request_body_too_large() {
            self.write_status(b"413 Request Entity Too Large");
            self.end_without_body(true);
            return false;
        }
        (self.connection().body_budget).set(self.context().max_request_body_size.get());
        true
    }

    /// The abort handler finds the reason in the state.
    #[cold]
    pub(super) fn refuse_request_body(&self) {
        self.connection().mark(State::HTTP_REQUEST_BODY_TOO_LARGE);
        self.abort_request();
        if self.is_closed() {
            return;
        }
        if self.state().is_http_status_called() {
            // The last chunk would make a truncated body look complete.
            return self.raw().close(CloseCode::failure);
        }
        self.write_status(b"413 Payload Too Large");
        self.end_without_body(true);
    }

    /// `total_len` is 0 if `data` is all of the body. False on backpressure.
    fn finish(
        &self,
        mut data: &[u8],
        mut total_len: u64,
        rest: Rest,
        close_connection: bool,
    ) -> bool {
        let connection = self.connection();
        if total_len == 0 {
            total_len = data.len() as u64;
        }
        self.mark_close(close_connection);
        if self.is_head_open() {
            self.end_head(BodyLen::Known(total_len));
        }
        if self.is_chunked() {
            return self.finish_chunked(data, total_len, rest);
        }
        if connection.framing() == State::HTTP_BODY_NONE {
            (data, total_len) = (b"", 0);
        }
        connection.mark(State::HTTP_END_CALLED);

        let mut is_written = true;
        // An empty write would try to send the buffer.
        if !data.is_empty() {
            let written = self.socket().write_with(data, rest, 0);
            (connection.offset).update(|offset| offset + written.len as u64);
            is_written = written.len == data.len() && !written.has_backpressure;
        }
        self.reset_timeout();
        if connection.offset.get() == total_len {
            self.complete();
        }
        is_written
    }

    fn finish_chunked(&self, data: &[u8], total_len: u64, rest: Rest) -> bool {
        const AFTER_LAST_DATA: &[u8] = b"\r\n0\r\n\r\n";
        let connection = self.connection();
        connection.mark(State::HTTP_WRITE_CALLED);
        if connection.has(State::HTTP_NODE_HAS_RESPONSE_TRAILERS) {
            self.write_body(data, b"\r\n");
            self.socket().write(&connection.http().last_chunk.take());
            connection.unmark(State::HTTP_NODE_HAS_RESPONSE_TRAILERS);
        } else if data.is_empty() {
            self.socket().write(b"0\r\n\r\n");
        } else if rest == Rest::LeaveToCaller
            && let Ok(chunk_len) = u32::try_from(total_len)
        {
            let mut head = [0; 10];
            let head = match connection.has(State::HTTP_END_CALLED) {
                true => b"",
                false => chunk_head(&mut head, chunk_len),
            };
            connection.mark(State::HTTP_END_CALLED);
            let written = (self.socket()).write_framed(head, data, AFTER_LAST_DATA, rest);
            (connection.offset).update(|offset| offset + written.len as u64);
            if connection.offset.get() != total_len {
                self.reset_timeout();
                return false;
            }
        } else {
            self.write_body(data, AFTER_LAST_DATA);
        }
        if !self.complete() {
            self.reset_timeout();
        }
        true
    }

    pub(super) fn end_response(&self) {
        let connection = self.connection();
        connection.clear_response_handlers();
        // The body of a request to `node:http` outlives its response.
        if !connection.is_node.get() {
            connection.on_data.set(None);
        }
        connection.unmark(State::HTTP_RESPONSE_PENDING);
        let has_parked_bytes = connection.has(State::HTTP_HAS_PARKED_BYTES);
        (connection.is_idle).set(connection.queued_responses.get() == 0 && !has_parked_bytes);
        if has_parked_bytes {
            self.raw().request_writable();
        }
    }

    /// True if that closed the socket.
    pub(super) fn complete(&self) -> bool {
        let connection = self.connection();
        self.end_response();
        let is_parsing = connection.is_parsing.get();
        if !self.is_corked() {
            // The rest of the read can be the body of the request.
            return !(is_parsing && connection.is_node.get()) && self.close_if_done();
        }
        if !is_parsing {
            self.uncork();
            return self.close_if_done();
        }
        // What needed no JavaScript is sent with the other responses to this read.
        if connection.is_node.get() || connection.has(State::HTTP_SEND_WHEN_COMPLETE) {
            self.uncork();
        }
        false
    }

    #[inline]
    pub(super) fn close_if_done(&self) -> bool {
        self.connection().closes_after_response() && self.close_if_sent()
    }

    fn close_if_sent(&self) -> bool {
        let is_sent = self.has_responded() && self.has_fully_drained();
        if is_sent {
            self.close_after_last_byte();
        }
        is_sent
    }

    /// What the peer still sends must not reset the connection under it. `node:http` closes like `destroySoon()`.
    pub(super) fn close_after_last_byte(&self) {
        let connection = self.connection();
        if !connection.is_node.get() {
            self.uncork();
            // Nothing waits for the peer to answer the FIN.
            self.report_gone();
            self.abort_request();
            if self.is_closed() {
                return;
            }
            // So that what TLS still delivers is dropped.
            connection.mark(State::HTTP_CONNECTION_CLOSE);
            connection.unmark(State::HTTP_RESPONSE_PENDING);
            if !self.can_close_without_lingering() {
                return self.raw().close_lingering();
            }
        }
        self.raw().shutdown();
        self.close();
    }

    fn can_close_without_lingering(&self) -> bool {
        let connection = self.connection();
        let len = u64::from(connection.fields_len.get()) + connection.offset.get();
        connection.has(State::HTTP_PEER_SENT_ALL)
            && !connection.has(State::HTTP_WRITE_CALLED)
            && len <= MAX_LEN_WITHOUT_LINGERING
            && connection.pauses.get().is_empty()
            && ((connection.is_parsing.get() && !self.is_ssl())
                || self.raw().queued_input() != QueuedInput::Data)
    }

    /// The last that the handler of the request hears.
    pub(super) fn abort_request(&self) {
        let connection = self.connection();
        connection.on_data.set(None);
        connection.on_writable.set(None);
        connection.on_timeout.set(None);
        if let Some(on_aborted) = connection.on_aborted.take() {
            on_aborted(self, connection.user_data.get());
        }
    }

    pub(super) fn close(&self) {
        self.uncork();
        match self.get_buffered_amount() {
            0 => self.raw().close(CloseCode::normal),
            _ => self.close_truncated(),
        }
    }

    /// A close_notify would say that the stream is whole.
    pub(super) fn close_truncated(&self) {
        self.uncork();
        self.raw().close(match self.is_ssl() {
            true => CloseCode::fast_shutdown,
            false => CloseCode::normal,
        });
    }

    pub(super) fn close_over_unfinished_response(&self) {
        if self.is_close_delimited_and_unfinished() {
            return self.raw().close(CloseCode::failure);
        }
        self.raw().close(CloseCode::fast_shutdown);
        // It drops what TLS holds back.
        self.raw().close(CloseCode::fast_shutdown);
    }

    /// For what ends with `end_without_body` or `end_send_file`, outside of `corked`.
    pub(crate) fn close_if_done_and_marked(&self) {
        if !self.is_closed() && !self.is_corked() {
            self.close_if_done();
        }
    }

    pub(crate) fn close_if_idle(&self, waits_for_close_notify: bool) -> bool {
        let connection = self.connection();
        if !connection.is_idle.get() {
            return false;
        }
        if connection.is_node.get() {
            let is_request_open = connection.request_start_ms.get() != 0;
            // The parser still counts its body.
            let has_refused_head = !is_request_open
                && connection.has(State::HTTP_NODE_PARSING_STOPPED)
                && connection.parse_error.get().is_none();
            // In the handler of a request, the parser has not begun a chunked body yet.
            if !has_refused_head
                && (is_request_open && connection.on_data.get().is_some()
                    || connection.is_receiving_request())
            {
                return false;
            }
            if is_request_open && !self.has_fully_drained() {
                connection.mark(State::HTTP_CLOSE_WHEN_IDLE);
                return false;
            }
        } else if !self.has_fully_drained() {
            return false;
        }
        self.uncork();
        if self.is_ssl() && !waits_for_close_notify && self.get_buffered_amount() == 0 {
            self.close_after_last_byte();
        } else {
            self.close();
        }
        true
    }

    /// For the graceful stop of `Bun.serve()`. At most one more request is handled.
    pub(crate) fn close_when_idle(&self) {
        let connection = self.connection();
        connection.mark(State::HTTP_CLOSE_WHEN_IDLE);
        if connection.has(State::HTTP_HAS_PARKED_BYTES) {
            return;
        }
        if !self.has_responded() || connection.is_idle.get() {
            return connection.mark(State::HTTP_CONNECTION_CLOSE);
        }
        connection.idle_timeout.update(seconds_after_stop);
        // A handshake keeps its own timeout.
        if connection.is_open.get() {
            self.reset_timeout();
        }
    }

    pub(crate) fn set_on_writable(&self, handler: OnWritable, user_data: *mut c_void) {
        self.connection().writable_user_data.set(user_data);
        self.connection().on_writable.set(Some(handler));
    }

    pub(crate) fn clear_on_writable(&self) {
        self.connection().on_writable.set(None);
        self.connection().writable_user_data.set(ptr::null_mut());
    }

    pub(crate) fn set_on_aborted(&self, handler: OnEvent, user_data: *mut c_void) {
        if !self.is_closed() {
            self.connection().user_data.set(user_data);
            self.connection().on_aborted.set(Some(handler));
        }
    }

    pub(crate) fn clear_aborted(&self) {
        if !self.is_closed() {
            self.connection().on_aborted.set(None);
        }
    }

    pub(crate) fn set_on_timeout(&self, handler: OnEvent, user_data: *mut c_void) {
        if !self.is_closed() {
            self.connection().user_data.set(user_data);
            self.connection().on_timeout.set(Some(handler));
        }
    }

    pub(crate) fn clear_timeout(&self) {
        self.connection().on_timeout.set(None);
    }

    pub(crate) fn set_on_data(&self, handler: Option<OnData>, user_data: *mut c_void) {
        if !self.is_closed() {
            self.connection().user_data.set(user_data);
            self.connection().on_data.set(handler);
            self.connection().received_since_timeout.set(0);
        }
    }

    pub(crate) fn clear_on_data(&self) {
        self.set_on_data(None, ptr::null_mut());
    }

    /// Removes the handlers that were attached with `user_data`. Those of another owner stay.
    pub(crate) fn clear_handlers_of(&self, user_data: *mut c_void) {
        if self.is_closed() {
            return;
        }
        let connection = self.connection();
        if connection.writable_user_data.get() == user_data {
            self.clear_on_writable();
        }
        if connection.user_data.get() == user_data {
            connection.on_aborted.set(None);
            connection.on_timeout.set(None);
            connection.on_data.set(None);
            connection.user_data.set(ptr::null_mut());
        }
    }
}
