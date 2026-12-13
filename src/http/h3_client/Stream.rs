//! One in-flight HTTP/3 request. Created when the request is enqueued on a
//! `ClientSession`; the lsquic stream is bound later from
//! `callbacks.onStreamOpen` (lsquic creates streams asynchronously once
//! MAX_STREAMS credit is available). Owned by the session's `pending` list
//! until `ClientSession.detach`.

use core::ptr::NonNull;
use core::sync::atomic::Ordering;

use bun_uws::quic;

use super::ClientSession;
use crate::h3_client as h3;
use crate::{Headers, InFlightRequest};

pub(crate) enum RequestBody {
    /// `sent` bytes of `client.request_body()` are already written.
    Bytes {
        sent: usize,
    },
    Stream,
}

pub struct Stream {
    // BACKREF: owned by `session.pending`; session outlives every Stream it holds.
    pub(crate) session: bun_ptr::BackRef<ClientSession>,
    pub(crate) client: Option<InFlightRequest>,
    // FFI handle into lsquic; bound in `callbacks.onStreamOpen`, reset in `ClientSession::detach`.
    pub(crate) qstream: Option<NonNull<quic::Stream>>,

    pub(crate) decoded_headers: Headers,
    pub(crate) body_buffer: Vec<u8>,
    pub(crate) status_code: u16,

    pub(crate) request_body: RequestBody,
    pub(crate) headers_sent: bool,
    pub(crate) request_body_done: bool,
    pub(crate) headers_delivered: bool,
    /// The origin did not process the request. It ended the stream with
    /// H3_REQUEST_REJECTED, or the stream is above the id in its GOAWAY.
    pub(crate) peer_rejected: bool,
}

impl Stream {
    pub(crate) fn new(session: &ClientSession) -> Stream {
        Stream {
            session: bun_ptr::BackRef::new(session),
            client: None,
            qstream: None,
            decoded_headers: Headers::default(),
            body_buffer: Vec::new(),
            status_code: 0,
            request_body: RequestBody::Bytes { sent: 0 },
            headers_sent: false,
            request_body_done: false,
            headers_delivered: false,
            peer_rejected: false,
        }
    }

    /// Mutable access to the bound lsquic stream handle.
    ///
    /// INVARIANT: `qstream` is set in `callbacks::on_stream_open` and remains
    /// valid until `callbacks::on_stream_close` / `ClientSession::detach`
    /// nulls it. The `quic::Stream` is an FFI-owned allocation distinct from
    /// `self`, so the returned `&mut` does not alias `self`. HTTP-thread-only.
    #[inline]
    pub(crate) fn qstream_mut<'s>(&self) -> Option<&'s mut quic::Stream> {
        // SAFETY: see INVARIANT above.
        self.qstream.map(|mut qs| unsafe { qs.as_mut() })
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        h3::LIVE_STREAMS.fetch_sub(1, Ordering::Relaxed);
    }
}
