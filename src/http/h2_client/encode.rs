//! Outbound request encoding for the fetch() HTTP/2 client: connection
//! preface, HEADERS/CONTINUATION serialisation via HPACK, and DATA framing
//! under both flow-control windows. Free functions over `&mut Conn`.

use super::client_session::{Conn, Streams};
use super::stream::Stream;
use super::{LOCAL_INITIAL_WINDOW_SIZE, LOCAL_MAX_HEADER_LIST_SIZE, WRITE_BUFFER_HIGH_WATER};
use crate::http_request_body::HTTPRequestBody;
use crate::internal_state::{HTTPStage, OutgoingBody};
use crate::{HTTPClient, Request};
use bun_core::strings;
use bun_hpack::Indexing;
use bun_http_types::h2::flow_control::DEFAULT_WINDOW_SIZE;
use bun_http_types::h2::frame::{CONNECTION_PREFACE, FrameType, flags};
use bun_http_types::h2::settings::{self, SettingId};

pub(crate) fn write_preface(conn: &mut Conn) {
    conn.queue(CONNECTION_PREFACE);

    let settings = [
        settings::entry(SettingId::EnablePush as u16, 0),
        settings::entry(
            SettingId::InitialWindowSize as u16,
            LOCAL_INITIAL_WINDOW_SIZE,
        ),
        settings::entry(
            SettingId::MaxHeaderListSize as u16,
            LOCAL_MAX_HEADER_LIST_SIZE,
        ),
    ];
    conn.write_frame(FrameType::Settings, 0, 0, settings.as_flattened());

    // Connection-level window starts at 64 KiB regardless of SETTINGS;
    // open it to match the per-stream window so the first response isn't
    // throttled before our first WINDOW_UPDATE.
    conn.write_window_update(0, LOCAL_INITIAL_WINDOW_SIZE - DEFAULT_WINDOW_SIZE);
    conn.preface_sent = true;
}

/// One classification pass per request header replaces a dozen case-insensitive
/// string compares. Names are lowercased once (required for the wire anyway),
/// then dispatched by length+content.
#[derive(Copy, Clone, Eq, PartialEq)]
enum RequestHeader {
    /// RFC 9113 §8.2.2 hop-by-hop: never forwarded.
    Drop,
    /// Promoted to `:authority`, then dropped.
    Host,
    /// Forwarded only if value is exactly "trailers".
    Te,
    /// Dropped under Expect: 100-continue (body may be abandoned).
    ContentLength,
    /// Triggers awaiting_continue when value is "100-continue".
    Expect,
    /// Forwarded with HPACK never-index so they don't enter the dynamic table.
    Sensitive,
}

// The match is case-sensitive; the first pass below pre-lowercases the probe
// so that suffices (header name matching must be case-insensitive).
fn classify_request_header(name: &[u8]) -> Option<RequestHeader> {
    Some(match name {
        b"connection" => RequestHeader::Drop,
        b"keep-alive" => RequestHeader::Drop,
        b"proxy-connection" => RequestHeader::Drop,
        b"transfer-encoding" => RequestHeader::Drop,
        b"upgrade" => RequestHeader::Drop,
        b"host" => RequestHeader::Host,
        b"te" => RequestHeader::Te,
        b"content-length" => RequestHeader::ContentLength,
        b"expect" => RequestHeader::Expect,
        b"authorization" => RequestHeader::Sensitive,
        b"cookie" => RequestHeader::Sensitive,
        b"set-cookie" => RequestHeader::Sensitive,
        _ => return None,
    })
}

/// `Err` leaves the connection and its HPACK table as they were: nothing of the request was queued.
pub(crate) fn write_request(
    conn: &mut Conn,
    client: &HTTPClient,
    stream: &mut Stream,
    request: &Request<'_>,
) -> crate::Result<()> {
    let fits = |name: &[u8], value: &[u8]| name.len() + value.len() <= bun_hpack::MAX_FIELD_LEN;
    let mut authority: &[u8] = client.url.get().host;
    let mut has_expect_continue = false;
    let mut lower_buf = [0u8; 256];
    for h in request.headers {
        if !fits(h.name(), h.value()) {
            return Err(crate::Error::UnableToEncode);
        }
        // Pre-lowercase for the case-insensitive lookup.
        let lname: &[u8] = if h.name().len() <= lower_buf.len() {
            strings::copy_lowercase_if_needed(h.name(), &mut lower_buf)
        } else {
            continue; // long names can't match any of the short keys above
        };
        let Some(kind) = classify_request_header(lname) else {
            continue;
        };
        match kind {
            RequestHeader::Host => authority = h.value(),
            RequestHeader::Expect => {
                has_expect_continue =
                    strings::eql_case_insensitive_asciii_check_length(h.value(), b"100-continue");
            }
            _ => {}
        }
    }

    let path: &[u8] = if request.path.is_empty() {
        b"/"
    } else {
        request.path
    };
    let pseudo_headers: [(&[u8], &[u8]); 4] = [
        (b":method", request.method),
        (b":scheme", b"https"),
        (b":authority", authority),
        (b":path", path),
    ];
    if !pseudo_headers
        .iter()
        .all(|&(name, value)| fits(name, value))
    {
        return Err(crate::Error::UnableToEncode);
    }

    // `write_header_block` takes `&mut Conn`, so the scratch Vec moves out for the call.
    let mut encoded = core::mem::take(&mut conn.encode_scratch);
    encoded.clear();
    let mut block = conn.encoder.block(&mut encoded);
    for (name, value) in pseudo_headers {
        block.field(name, value, Indexing::Allowed);
    }

    for h in request.headers {
        // §8.2.1: field names MUST be lowercase on the wire. copy_lowercase_if_needed
        // returns the input slice unchanged when it's already lowercase, so
        // the common (Fetch-normalised) case is zero-copy.
        let mut heap: Vec<u8>;
        let name: &[u8] = if h.name().len() <= lower_buf.len() {
            strings::copy_lowercase_if_needed(h.name(), &mut lower_buf)
        } else {
            heap = vec![0u8; h.name().len()];
            strings::copy_lowercase_if_needed(h.name(), &mut heap)
        };
        let mut indexing = Indexing::Allowed;
        if let Some(kind) = classify_request_header(name) {
            match kind {
                RequestHeader::Drop | RequestHeader::Host => continue,
                RequestHeader::Te => {
                    if !strings::eql_case_insensitive_asciii_check_length(
                        strings::trim(h.value(), b" \t"),
                        b"trailers",
                    ) {
                        continue;
                    }
                }
                RequestHeader::ContentLength => {
                    if has_expect_continue {
                        continue;
                    }
                }
                RequestHeader::Sensitive => indexing = Indexing::Never,
                RequestHeader::Expect => {}
            }
        }
        block.field(name, h.value(), indexing);
    }

    let body = client.outgoing_body();

    if has_expect_continue && body != OutgoingBody::None {
        stream.awaiting_continue = true;
    }

    write_header_block(conn, stream.id, &encoded, body == OutgoingBody::None);
    if encoded.capacity() <= 64 * 1024 {
        conn.encode_scratch = encoded;
    }
    match body {
        OutgoingBody::Inline => {
            if !stream.awaiting_continue {
                write_pending_body(conn, client, stream, usize::MAX);
            }
        }
        OutgoingBody::Streamed => {}
        OutgoingBody::None => stream.sent_end_stream(),
    }
    Ok(())
}

pub(crate) fn write_header_block(conn: &mut Conn, stream_id: u32, block: &[u8], end_stream: bool) {
    let max: usize = conn.remote_max_frame_size as usize;
    let mut remaining = block;
    let mut first = true;
    loop {
        let chunk = &remaining[0..remaining.len().min(max)];
        remaining = &remaining[chunk.len()..];
        let last = remaining.is_empty();
        let mut frame_flags: u8 = 0;
        if last {
            frame_flags |= flags::END_HEADERS;
        }
        if first && end_stream {
            frame_flags |= flags::END_STREAM;
        }
        conn.write_frame(
            if first {
                FrameType::Headers
            } else {
                FrameType::Continuation
            },
            frame_flags,
            stream_id,
            chunk,
        );
        first = false;
        if last {
            break;
        }
    }
}

/// Frame `data` into DATA frames respecting `remote_max_frame_size` and
/// both flow-control windows. Returns bytes consumed; END_STREAM is set
/// on the final frame only when `end_stream` and all of `data` fit.
pub(crate) fn write_data_windowed(
    conn: &mut Conn,
    stream: &mut Stream,
    data: &[u8],
    end_stream: bool,
    cap: usize,
) -> usize {
    let mut remaining = data;
    let mut consumed: usize = 0;
    loop {
        let window = stream
            .send_window
            .available()
            .min(conn.send_window.available());
        if !remaining.is_empty() && window == 0 {
            break;
        }
        // Socket-side backpressure: don't keep memcpy'ing into write_buffer
        // once it's past the high-water mark — onWritable resumes us.
        if !remaining.is_empty() && conn.write_buffer.size() >= WRITE_BUFFER_HIGH_WATER {
            break;
        }
        if consumed >= cap && !remaining.is_empty() {
            break;
        }
        let chunk_len = remaining
            .len()
            .min(conn.remote_max_frame_size as usize)
            .min(window);
        let last = chunk_len == remaining.len();
        conn.write_frame(
            FrameType::Data,
            if last && end_stream {
                flags::END_STREAM
            } else {
                0
            },
            stream.id,
            &remaining[0..chunk_len],
        );
        stream.send_window.consume(chunk_len);
        conn.send_window.consume(chunk_len);
        consumed += chunk_len;
        remaining = &remaining[chunk_len..];
        if last {
            break;
        }
    }
    consumed
}

/// Push as much of `stream`'s request body as the send windows allow.
/// Buffers into `write_buffer`; caller flushes.
pub(crate) fn drain_send_body(conn: &mut Conn, stream: &mut Stream, cap: usize) {
    if let Some(mut client) = stream.client.take() {
        write_body(conn, &mut client, stream, cap);
        client.trace_request_stage();
        stream.client = Some(client);
    }
}

fn write_pending_body(conn: &mut Conn, client: &HTTPClient, stream: &mut Stream, cap: usize) {
    let pending = &client.request_body()[stream.body_sent..];
    let sent = write_data_windowed(conn, stream, pending, true, cap);
    stream.body_sent += sent;
    if sent == pending.len() {
        stream.sent_end_stream();
    }
}

fn write_body(conn: &mut Conn, client: &mut HTTPClient, stream: &mut Stream, cap: usize) {
    if stream.local_closed() || stream.awaiting_continue || stream.fatal_error.is_some() {
        return;
    }
    match &mut client.state.original_request_body {
        HTTPRequestBody::Bytes(_) => {
            write_pending_body(conn, client, stream, cap);
            if stream.local_closed() {
                client.state.request_stage = HTTPStage::Done;
            }
        }
        HTTPRequestBody::Stream(body) => {
            let ended = body.ended;
            let Some(sb) = body.buffer.as_deref() else {
                return;
            };
            let mut locked = sb.lock();
            let buffer = &mut *locked;
            let data = buffer.slice();
            let data_len = data.len();
            if data_len == 0 && !ended {
                drop(locked);
                return;
            }
            let sent = write_data_windowed(conn, stream, data, ended, cap);
            buffer.cursor += sent;
            let drained = buffer.is_empty();
            if drained {
                buffer.reset();
            }
            if drained && ended {
                stream.sent_end_stream();
                client.state.request_stage = HTTPStage::Done;
            } else if drained && data_len > 0 {
                client.owner.reborrow().on_drain();
            }
            drop(locked);
            if stream.local_closed() {
                body.buffer = None;
            }
        }
        HTTPRequestBody::Sendfile(_) => unreachable!(),
    }
}

/// True if it stopped at `WRITE_BUFFER_HIGH_WATER` with body bytes still sendable.
pub(crate) fn drain_send_bodies(conn: &mut Conn, streams: &mut Streams) -> bool {
    // Round-robin: each pass gives every uploader at most one
    // remote_max_frame_size slice before the next stream gets a turn, so
    // the lowest-index stream can't monopolise `conn.send_window`.
    let slice: usize = conn.remote_max_frame_size as usize;
    loop {
        if conn.send_window.available() == 0 {
            return false;
        }
        if conn.write_buffer.size() >= WRITE_BUFFER_HIGH_WATER {
            return true;
        }
        let mut progressed = false;
        for s in streams.values_mut() {
            if s.local_closed() || s.send_window.available() == 0 {
                continue;
            }
            let before = conn.send_window;
            drain_send_body(conn, s, slice);
            if conn.send_window != before || s.local_closed() {
                progressed = true;
            }
        }
        if !progressed {
            return false;
        }
    }
}
