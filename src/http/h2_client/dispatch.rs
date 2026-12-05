//! Inbound frames of the fetch() HTTP/2 client: the checks that depend on this connection's streams. `bun_http_types::h2` makes the rest.

use bun_http_types::h2::fields;
use bun_http_types::h2::frame::{
    self, ErrorCode, FRAME_HEADER_SIZE, Frame, FrameHeader, FrameType, NextFrame, flags,
};
use bun_http_types::h2::header_block::HeaderBlockError;
use bun_http_types::h2::settings::{DEFAULT_MAX_FRAME_SIZE, SettingId};
use bun_http_types::h2::stream::State as StreamState;

use super::client_session::{ClientSession, stream_mut};
use super::stream::Stream;
use super::{LOCAL_MAX_CONTINUATIONS, LOCAL_MAX_HEADER_LIST_SIZE, WRITE_BUFFER_CONTROL_LIMIT};
use bun_ptr::AliasableBox;

use crate::Headers;

bun_core::declare_scope!(h2_client, hidden);

/// Dispatch every complete frame in `buf` and return the number of bytes
/// consumed. The caller spills the unconsumed tail (a partial frame) into
/// `read_buffer`. Operating on a borrowed slice lets `onData` parse
/// straight from the socket chunk in the common case where no partial
/// frame is carried over, saving one memcpy of every body byte.
pub(crate) fn parse_frames(session: &mut ClientSession, buf: &[u8]) -> usize {
    let mut consumed: usize = 0;
    while session.fatal_error.is_none() {
        // We never advertise a SETTINGS_MAX_FRAME_SIZE above the default, which also caps `read_buffer`.
        match frame::next_frame(&buf[consumed..], DEFAULT_MAX_FRAME_SIZE) {
            Ok(NextFrame::Complete { header, payload }) => {
                dispatch_frame(session, &header, payload);
                consumed += FRAME_HEADER_SIZE + payload.len();
            }
            Ok(NextFrame::NeedHeader | NextFrame::Partial { .. }) => break,
            Err(_) if !session.settings_received && buf.starts_with(b"HTTP/1.") => {
                session.fatal_error = Some(crate::Error::HTTP2Unsupported);
            }
            Err(err) => session.fatal_error = Some(error_for(err.code)),
        }
    }
    consumed
}

/// RFC 9113 §5.1.1: an id we never used. Push is disabled, so that includes every even id.
fn is_idle_stream(session: &ClientSession, stream_id: u32) -> bool {
    stream_id & 1 == 0 || stream_id >= session.next_stream_id
}

fn dispatch_frame(session: &mut ClientSession, header: &FrameHeader, payload: &[u8]) {
    bun_core::scoped_log!(
        h2_client,
        "frame type={} len={} flags={} stream={}",
        header.frame_type,
        header.length,
        header.flags,
        header.stream_id
    );
    let stream_id = header.stream_id;

    if !session.header_block.admits(header) {
        session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        return;
    }
    // RFC 9113 §3.4: the server connection preface is a SETTINGS frame and
    // MUST be the first frame. Without this, GOAWAY-before-SETTINGS leaves
    // coalesced waiters in `pending_attach` forever (drainPending is gated
    // on settings_received and maybeRelease won't run while it's non-empty).
    if !session.settings_received && header.frame_type != FrameType::Settings as u8 {
        session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        return;
    }

    let frame = match Frame::parse(header, payload, usize::MAX) {
        Ok(frame) => frame,
        Err(err) if err.stream_id == 0 => {
            session.fatal_error = Some(error_for(err.code));
            return;
        }
        Err(err) => {
            match session
                .streams
                .get(&err.stream_id)
                .map(AliasableBox::as_ptr)
            {
                Some(stream_ptr) => {
                    let stream = stream_mut(stream_ptr);
                    session.rst_stream(stream, err.code);
                    stream.fatal_error = Some(error_for(err.code));
                }
                None if is_idle_stream(session, err.stream_id) => {
                    session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
                }
                None => {}
            }
            return;
        }
    };

    match frame {
        Frame::Settings(entries) => {
            for (id, value) in entries {
                match SettingId::from_u16(id) {
                    Some(SettingId::MaxFrameSize) => session.remote_max_frame_size = value,
                    Some(SettingId::MaxConcurrentStreams) => {
                        session.remote_max_concurrent_streams = value;
                    }
                    Some(SettingId::HeaderTableSize) => {
                        session.encoder.set_max_table_size(value);
                    }
                    Some(SettingId::InitialWindowSize) => {
                        // RFC 9113 §6.9.2: the change applies to every open stream's window.
                        let delta =
                            i64::from(value) - i64::from(session.remote_initial_window_size);
                        session.remote_initial_window_size = value;
                        for s_ptr in session.streams.values().iter().map(AliasableBox::as_ptr) {
                            if stream_mut(s_ptr).send_window.shift(delta).is_err() {
                                session.fatal_error = Some(crate::Error::HTTP2FlowControlError);
                                return;
                            }
                        }
                    }
                    _ => {}
                }
            }
            if session.write_buffer.size() >= WRITE_BUFFER_CONTROL_LIMIT {
                session.fatal_error = Some(crate::Error::HTTP2EnhanceYourCalm);
                return;
            }
            session.write_frame(FrameType::Settings, flags::ACK, 0, &[]);
            session.settings_received = true;
        }
        Frame::SettingsAck => {}
        Frame::WindowUpdate { increment } => {
            if stream_id == 0 {
                if session.conn_send_window.increase(increment).is_err() {
                    session.fatal_error = Some(crate::Error::HTTP2FlowControlError);
                    return;
                }
                session.stream_progressed = true;
            } else if let Some(stream_ptr) =
                session.streams.get(&stream_id).map(AliasableBox::as_ptr)
            {
                let stream = stream_mut(stream_ptr);
                // §6.9.1: overflow on a stream is a stream error; RST_STREAM and fail just that one.
                if let Err(code) = stream.send_window.increase(increment) {
                    session.rst_stream(stream, code);
                    stream.fatal_error = Some(crate::Error::HTTP2FlowControlError);
                    return;
                }
                session.stream_progressed = true;
            } else if is_idle_stream(session, stream_id) {
                session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
            }
        }
        Frame::Ping {
            ack: false,
            payload,
        } => {
            if session.write_buffer.size() >= WRITE_BUFFER_CONTROL_LIMIT {
                session.fatal_error = Some(crate::Error::HTTP2EnhanceYourCalm);
                return;
            }
            session.write_frame(FrameType::Ping, flags::ACK, 0, &payload);
        }
        Frame::Ping { ack: true, .. } => session.awaiting_ping_ack = false,
        Frame::Headers {
            fragment,
            end_stream,
            end_headers,
        } => {
            match session.streams.get(&stream_id).map(AliasableBox::as_ptr) {
                Some(stream_ptr) => {
                    session.stream_progressed = true;
                    session.liveness_ping_spent = false;
                    let stream = stream_mut(stream_ptr);
                    if stream.remote_closed() {
                        stream
                            .fatal_error
                            .get_or_insert(crate::Error::HTTP2ProtocolError);
                    }
                    stream.headers_end_stream = end_stream;
                }
                None if is_idle_stream(session, stream_id) => {
                    session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
                    return;
                }
                // Our RST_STREAM crossed this HEADERS.
                None => reset_stream_frame_received(session),
            }
            if session.header_block.begin(stream_id, fragment, end_headers) {
                on_header_block(session, stream_id);
            }
        }
        Frame::Continuation {
            fragment,
            end_headers,
        } => match session.header_block.push(
            fragment,
            end_headers,
            LOCAL_MAX_CONTINUATIONS,
            LOCAL_MAX_HEADER_LIST_SIZE as usize,
        ) {
            Ok(true) => on_header_block(session, stream_id),
            Ok(false) => {}
            Err(HeaderBlockError::TooManyContinuations) => {
                session.fatal_error = Some(crate::Error::HTTP2EnhanceYourCalm);
            }
            Err(HeaderBlockError::TooLarge) => {
                session.fatal_error = Some(crate::Error::HTTP2HeaderListTooLarge);
            }
        },
        Frame::Data { data, end_stream } => {
            // Padding counts against both windows (§6.9.1).
            session.conn_recv_window.on_data(payload.len());
            if session.conn_recv_window.is_overflowed(0) {
                session.fatal_error = Some(crate::Error::HTTP2FlowControlError);
                return;
            }
            let Some(stream_ptr) = session.streams.get(&stream_id).map(AliasableBox::as_ptr) else {
                // DATA on a stream we already closed or reset is ignored.
                if is_idle_stream(session, stream_id) {
                    session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
                }
                reset_stream_frame_received(session);
                return;
            };
            let stream = stream_mut(stream_ptr);
            session.stream_progressed = true;
            session.liveness_ping_spent = false;
            // §8.1.1: DATA before the *final* response HEADERS is malformed —
            // a 1xx alone (status_code still 0) doesn't satisfy this.
            if stream.status_code == 0 {
                session.rst_stream(stream, ErrorCode::PROTOCOL_ERROR);
                stream.fatal_error = Some(crate::Error::HTTP2ProtocolError);
                return;
            }
            // §5.1: DATA on a half-closed(remote) or reset stream is
            // STREAM_CLOSED. Without this, frames in the same TCP read as
            // END_STREAM would be appended to body_buffer before the
            // deliver loop swaps the stream out.
            if stream.remote_closed() {
                stream
                    .fatal_error
                    .get_or_insert(crate::Error::HTTP2ProtocolError);
                return;
            }
            stream.recv_window.on_data(payload.len());
            // The window is what bounds the bytes held for a paused consumer.
            if stream.recv_window.is_overflowed(0) {
                session.rst_stream(stream, ErrorCode::FLOW_CONTROL_ERROR);
                stream.fatal_error = Some(crate::Error::HTTP2FlowControlError);
                return;
            }
            if end_stream {
                stream.recv_end_stream();
            }
            stream.body_buffer.extend_from_slice(data);
        }
        Frame::RstStream { code } => {
            if is_idle_stream(session, stream_id) {
                session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
                return;
            }
            let Some(stream_ptr) = session.streams.get(&stream_id).map(AliasableBox::as_ptr) else {
                return;
            };
            let stream = stream_mut(stream_ptr);
            if stream.rst_done {
                // First RST_STREAM wins; a later STREAM_CLOSED for in-flight DATA is ignored.
                return;
            }
            let had_response = stream.remote_closed();
            stream.rst_done = true;
            stream.state = StreamState::Closed;
            // RFC 9113 §8.1: after END_STREAM it only says "stop uploading". Before it, the body is truncated.
            if had_response {
                return;
            }
            stream.fatal_error = Some(match code {
                ErrorCode::REFUSED_STREAM => crate::Error::HTTP2RefusedStream,
                ErrorCode::CANCEL => crate::Error::HTTP2Cancel,
                ErrorCode::ENHANCE_YOUR_CALM => crate::Error::HTTP2EnhanceYourCalm,
                ErrorCode::INADEQUATE_SECURITY => crate::Error::HTTP2InadequateSecurity,
                _ => crate::Error::HTTP2StreamReset,
            });
            stream.http1_required = code == ErrorCode::HTTP_1_1_REQUIRED;
        }
        Frame::GoAway {
            last_stream_id,
            code,
            ..
        } => {
            session.goaway_received = true;
            let graceful = code == ErrorCode::NO_ERROR;
            let http1_required = code == ErrorCode::HTTP_1_1_REQUIRED;
            for s_ptr in session.streams.values().iter().map(AliasableBox::as_ptr) {
                let s = stream_mut(s_ptr);
                if s.id > last_stream_id {
                    s.http1_required |= http1_required;
                    s.fatal_error = Some(if graceful {
                        crate::Error::HTTP2RefusedStream
                    } else {
                        crate::Error::HTTP2GoAway
                    });
                } else if !graceful && !s.remote_closed() {
                    // RFC 9113 §6.8: streams ≤ last_stream_id "might
                    // still complete successfully" — don't discard a
                    // response that already finished in this same read.
                    s.fatal_error = Some(crate::Error::HTTP2GoAway);
                    // The server may have processed this stream, so only an idempotent request is sent again.
                    s.http1_required |= http1_required
                        && s.client.as_ref().is_some_and(|c| c.method.is_idempotent());
                }
            }
        }
        // We send SETTINGS_ENABLE_PUSH = 0.
        Frame::PushPromise { .. } => {
            session.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        }
        Frame::Priority | Frame::AltSvc | Frame::Origin | Frame::Unknown => {}
    }
}

/// END_HEADERS arrived. A block for a stream we no longer track is still decoded, to keep the HPACK table in sync (RFC 9113 §4.3).
fn on_header_block(session: &mut ClientSession, stream_id: u32) {
    let block = session.header_block.take();
    match session.streams.get(&stream_id).map(AliasableBox::as_ptr) {
        Some(stream_ptr) => {
            let stream = stream_mut(stream_ptr);
            if stream.headers_end_stream {
                stream.recv_end_stream();
            }
            decode_header_block(session, stream, &block);
        }
        None => decode_and_discard(session, &block),
    }
    session.header_block.recycle(block);
}

fn decode_and_discard(session: &mut ClientSession, block: &[u8]) {
    let mut scratch = Vec::new();
    let mut fields = session.decoder.decode(block, &mut scratch);
    loop {
        match fields.next() {
            Ok(Some(_)) => {}
            Ok(None) => return,
            Err(_) => {
                session.fatal_error = Some(crate::Error::HTTP2CompressionError);
                return;
            }
        }
    }
}

/// HPACK-decode a header block at parse time. Runs for every
/// END_HEADERS so the dynamic table stays in sync regardless of how many
/// HEADERS frames arrive in one read. 1xx is decoded then
/// dropped; the final response is stored on the stream for delivery.
fn decode_header_block(session: &mut ClientSession, stream: &mut Stream, block: &[u8]) {
    let mut status: u32 = 0;
    let mut headers = Headers::default();
    // The size cap counts a value before the trim, so whitespace is not free.
    let mut untrimmed_len = 0;
    let mut seen_regular = false;
    let mut seen_status = false;
    // Stream-level malformations seen mid-decode. The loop MUST consume the
    // whole block regardless — the dynamic table is connection-scoped, so
    // bailing early would desync it for every sibling stream. The error is
    // applied once decoding completes.
    let mut malformed = false;

    let mut scratch = Vec::new();
    let mut fields = session.decoder.decode(block, &mut scratch);
    loop {
        let result = match fields.next() {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(_) => {
                // The decoder has already committed earlier fields from this
                // block to the connection-level dynamic table; the table is
                // now out of sync with the server's encoder. RFC 9113 §4.3:
                // a decoding error MUST be treated as a connection error of
                // type COMPRESSION_ERROR.
                session.fatal_error = Some(crate::Error::HTTP2CompressionError);
                return;
            }
        };
        if result.name.starts_with(b":") {
            // §8.3.2: only `:status` is defined for responses, MUST appear
            // before any regular field, and MUST NOT repeat. §8.1: not
            // allowed in trailers.
            if stream.status_code != 0 || seen_regular || seen_status || result.name != b":status" {
                malformed = true;
                continue;
            }
            seen_status = true;
            match bun_http_types::parse_status_pseudo_header(result.value) {
                Some(code) => status = u32::from(code),
                None => malformed = true,
            }
            continue;
        }
        seen_regular = true;
        if (stream.status_code != 0 && !stream.wants_trailers) || malformed {
            continue;
        }
        if is_malformed_response_field(result.name, result.value) {
            malformed = true;
            continue;
        }
        // Cap decoded size independently of the wire size: HPACK indexed
        // refs can amplify a small block into huge name/value pairs.
        untrimmed_len += result.name.len() + result.value.len();
        if untrimmed_len > LOCAL_MAX_HEADER_LIST_SIZE as usize {
            session.fatal_error = Some(crate::Error::HTTP2HeaderListTooLarge);
            return;
        }
        headers.append(result.name, trim_response_value(result.value));
    }

    if malformed {
        session.rst_stream(stream, ErrorCode::PROTOCOL_ERROR);
        stream.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        return;
    }

    // Trailers: status_code already set by an earlier HEADERS. RFC 9113
    // §8.1 — the trailers HEADERS MUST carry END_STREAM; otherwise the
    // server could interleave DATA → HEADERS → DATA and the second DATA
    // would be appended to the body.
    if stream.status_code != 0 {
        if !stream.headers_end_stream {
            stream.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        } else if stream.wants_trailers {
            stream.trailers = Some(Box::new(headers));
        }
        return;
    }

    if status == 0 {
        stream.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        return;
    }
    if status >= 100 && status < 200 {
        // Only `100 Continue` is the go-ahead for a withheld body; 102/103
        // are informational and do not satisfy `Expect: 100-continue`.
        if status == 100 {
            stream.awaiting_continue = false;
        }
        // RFC 9113 §8.1: a 1xx HEADERS that ends the stream is malformed.
        if stream.remote_closed() {
            stream.fatal_error = Some(crate::Error::HTTP2ProtocolError);
        }
        return;
    }

    stream.status_code = status;
    stream.decoded_headers = headers;
    stream.headers_ready = true;
    if stream.awaiting_continue {
        // Final status without a preceding 100: server has decided without
        // seeing the body. Half-close our side with an empty DATA so the
        // response can finish normally; Content-Length was already stripped
        // on this path so 0 bytes is not a §8.1.1 mismatch.
        stream.awaiting_continue = false;
        session.write_frame(FrameType::Data, flags::END_STREAM, stream.id, &[]);
        stream.sent_end_stream();
    }
}

/// HEADERS or DATA the peer sent before it saw the RST_STREAM of their stream. They are in
/// front of the ACK of a liveness PING, and a server's PING limit counts them as a response.
fn reset_stream_frame_received(session: &mut ClientSession) {
    session.stream_progressed |= session.awaiting_ping_ack;
    session.liveness_ping_spent = false;
}

/// RFC 9113 §8.2 and RFC 9114 §4.2, for a response: no field of an HTTP/1.1 connection, `te` included.
pub(crate) fn is_malformed_response_field(name: &[u8], value: &[u8]) -> bool {
    fields::is_malformed_name(name)
        || fields::is_connection_specific(name)
        || name == b"te"
        || fields::is_malformed_value(value)
}

/// RFC 9110 §5.5: a parser strips leading and trailing SP / HTAB. HPACK and QPACK do not.
pub(crate) fn trim_response_value(value: &[u8]) -> &[u8] {
    bun_core::strings::trim(value, b" \t")
}

fn error_for(code: ErrorCode) -> crate::Error {
    match code {
        ErrorCode::FRAME_SIZE_ERROR => crate::Error::HTTP2FrameSizeError,
        ErrorCode::FLOW_CONTROL_ERROR => crate::Error::HTTP2FlowControlError,
        ErrorCode::ENHANCE_YOUR_CALM => crate::Error::HTTP2EnhanceYourCalm,
        _ => crate::Error::HTTP2ProtocolError,
    }
}

pub(crate) fn error_code_for(err: crate::Error) -> ErrorCode {
    match err {
        crate::Error::HTTP2ProtocolError => ErrorCode::PROTOCOL_ERROR,
        crate::Error::HTTP2FrameSizeError => ErrorCode::FRAME_SIZE_ERROR,
        crate::Error::HTTP2FlowControlError => ErrorCode::FLOW_CONTROL_ERROR,
        crate::Error::HTTP2CompressionError => ErrorCode::COMPRESSION_ERROR,
        crate::Error::HTTP2HeaderListTooLarge | crate::Error::HTTP2EnhanceYourCalm => {
            ErrorCode::ENHANCE_YOUR_CALM
        }
        _ => ErrorCode::INTERNAL_ERROR,
    }
}
