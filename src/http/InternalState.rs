use crate::Error;
use bun_core::MutableString;
use bun_core::Output;
use bun_http1::{ChunkedDecoder, ResponseParser};
use bun_zlib::inflate;

use crate::{
    CertificateInfo, Decompressor, Encoding, HTTPRequestBody, HTTPResponseMetadata,
    UnfinishedStream,
};

bun_core::define_scoped_log!(log, HTTPInternalState, hidden);

/// Bounds the allocation that an untrusted gzip trailer can ask for.
pub(crate) const EXACT_SIZE_INFLATE_MAX: usize = 32 * 1024 * 1024;
/// A gzip body that arrived whole and is shorter is inflated in one pass, however it is read.
pub(crate) const WHOLE_INFLATE_BUDGET: usize = 512 * 1024;

/// ISIZE, the last 4 bytes of a gzip stream: the decoded size of its last member, modulo 4 GB.
fn gzip_trailer_size(buffer: &[u8]) -> Option<usize> {
    if buffer.len() <= 16 || buffer.len() >= 1024 * 1024 * 1024 {
        return None;
    }
    buffer
        .last_chunk::<4>()
        .map(|size| u32::from_le_bytes(*size) as usize)
}

// TODO: reduce the size of this struct
// Many of these fields can be moved to a packed struct and use less space

pub struct InternalState<'a> {
    pub(crate) response_parser: ResponseParser,
    /// This is the metadata containing the response headers, url and status code after the .headers phase are received
    /// will be turned None once returned to the user (the ownership is transferred to the user)
    /// this can happen after await fetch(...) and the body can continue streaming when this is already None
    /// the user will receive only chunks of the body stored in decoded_body
    pub(crate) metadata: Option<HTTPResponseMetadata>,
    pub(crate) trailers: Option<Box<crate::Headers>>,
    /// Content-Length, where the response has to go on to the end of its stream for its trailers.
    pub(crate) length_before_trailers: Option<usize>,
    pub(crate) flags: InternalStateFlags,

    pub(crate) transfer_encoding: Encoding,
    pub(crate) encoding: Encoding,
    pub(crate) chunked_decoder: ChunkedDecoder,
    pub(crate) decompressor: Decompressor,
    /// Decoded (post-decompression / post-chunked-decode) body bytes accumulate
    /// here. Delivered to the progress callback as a borrowed slice and cleared
    /// (cap-bounded) after the callback returns.
    pub(crate) decoded_body: MutableString,
    pub(crate) compressed_body: MutableString,
    /// Prefix of `compressed_body` the decoder has already taken.
    compressed_body_consumed: usize,
    total_decompressed: usize,
    compression_ratio: Option<f32>,
    pub(crate) content_length: Option<usize>,
    /// How long the connection can be reused after this response, from its `Keep-Alive: timeout=N` header.
    pub(crate) keepalive_reuse_ms: Option<u32>,
    pub(crate) total_body_received: usize,
    // Self-borrow into `original_request_body.bytes`; `RawSlice` carries the
    // outlives-holder invariant (the backing `original_request_body` is a
    // sibling field, so it lives exactly as long as this struct).
    pub(crate) request_body: bun_ptr::RawSlice<u8>,
    pub(crate) original_request_body: HTTPRequestBody<'a>,
    pub(crate) request_sent_len: usize,
    /// The serialized request head, held from its first partial write until all of it is out.
    /// `request_sent_len` indexes these bytes.
    pub(crate) partial_request_head: Vec<u8>,
    pub(crate) fail: Option<Error>,
    /// `errno` of the failed `connect(2)` when `fail` is `ConnectionRefused`.
    pub(crate) connect_errno: Option<bun_errno::SystemErrno>,
    /// Raw `getaddrinfo(3)` return code when `fail` is `DNSResolveFailed`;
    /// 0 otherwise. The JS side turns it into the resolver error
    /// (`ENOTFOUND`, ...) with `syscall`/`hostname`, matching `node:dns`.
    pub(crate) dns_error: i32,
    /// Owned copy of the hostname the failed lookup was for
    /// (`connected_url().hostname`: the proxy's when one is configured, else
    /// the post-redirect target). Captured on the HTTP thread at the failure
    /// so the JS side never dereferences the client's borrowed URL buffers.
    pub(crate) dns_hostname: Option<Box<[u8]>>,
    pub(crate) request_stage: HTTPStage,
    pub(crate) response_stage: HTTPStage,
    pub(crate) certificate_info: Option<CertificateInfo>,
}

/// The answer from the JS thread that a request is parked for.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum WaitingFor {
    /// Set when the TLS handshake completed but the user-supplied JS
    /// `checkServerIdentity` callback has not yet approved the peer
    /// certificate. While set, `on_writable` must not write any HTTP
    /// application data to the socket and `on_data` must treat incoming
    /// application data as unexpected. Cleared by
    /// `HTTPClient::resume_after_cert_check` once the JS thread reports the
    /// check passed (and implicitly by `InternalState::init()` on every
    /// redirect hop, so each hop re-parks independently).
    CertCheck,
    /// See [`crate::request_trace::Event::Redirect`].
    NextHopHeaders,
}

// Struct-of-bools so the
// HTTPClient state machine in lib.rs can use field syntax (`flags.allow_keepalive
// = true`) directly; pack into a bitfield if size ever matters.
#[derive(Clone, Copy)]
pub struct InternalStateFlags {
    pub(crate) allow_keepalive: bool,
    pub(crate) received_last_chunk: bool,
    /// The body counts as received, but the transport ended abnormally.
    pub(crate) was_cut_short: bool,
    pub(crate) resend_request_body_on_redirect: bool,
    pub(crate) waiting_for: Option<WaitingFor>,
    pub(crate) receive_paused: bool,
    /// Set once `HTTPClient::compress_body_for_send` has run for this attempt.
    /// Guards header-retry re-entries from compressing again. Cleared by
    /// `init()` so each redirect/retry hop re-compresses from the
    /// original uncompressed `original_request_body`.
    pub(crate) body_compressed: bool,
    /// Held input or buffered decoder output remains for `HTTPClient::send_held_body`.
    pub(crate) decompress_output_pending: bool,
    /// A resume has come, so the program has chosen how it takes the body.
    pub(crate) is_consumer_known: bool,
    /// `decoded_body` has chunks that were decoded before a malformed one. Report them before the failure.
    pub(crate) has_body_ahead_of_failure: bool,
    pub(crate) traced: Traced,
}

/// How much of the request has been reported as sent.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Traced {
    Nothing,
    Head,
    HeadAndBody,
}

impl InternalStateFlags {
    /// Field defaults: `allow_keepalive = true`, rest unset.
    const fn new() -> Self {
        Self {
            allow_keepalive: true,
            received_last_chunk: false,
            was_cut_short: false,
            resend_request_body_on_redirect: false,
            waiting_for: None,
            receive_paused: false,
            body_compressed: false,
            decompress_output_pending: false,
            is_consumer_known: false,
            has_body_ahead_of_failure: false,
            traced: Traced::Nothing,
        }
    }
}

impl Default for InternalState<'_> {
    fn default() -> Self {
        Self {
            response_parser: ResponseParser::default(),
            metadata: None,
            trailers: None,
            length_before_trailers: None,
            flags: InternalStateFlags::new(),
            transfer_encoding: Encoding::Identity,
            encoding: Encoding::Identity,
            chunked_decoder: ChunkedDecoder::default(),
            decompressor: Decompressor::None,
            decoded_body: MutableString::init_empty(),
            compressed_body: MutableString::init_empty(),
            compressed_body_consumed: 0,
            total_decompressed: 0,
            compression_ratio: None,
            content_length: None,
            keepalive_reuse_ms: None,
            total_body_received: 0,
            request_body: bun_ptr::RawSlice::EMPTY,
            original_request_body: HTTPRequestBody::Bytes(b""),
            request_sent_len: 0,
            partial_request_head: Vec::new(),
            fail: None,
            connect_errno: None,
            dns_error: 0,
            dns_hostname: None,
            request_stage: HTTPStage::Pending,
            response_stage: HTTPStage::Pending,
            certificate_info: None,
        }
    }
}

/// How HTTP/2 and HTTP/3 send the request's body.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum OutgoingBody {
    None,
    Inline,
    Streamed,
}

impl<'a> InternalState<'a> {
    pub(crate) fn init(body: HTTPRequestBody<'a>) -> InternalState<'a> {
        let request_body = bun_ptr::RawSlice::new(body.slice());
        InternalState {
            original_request_body: body,
            request_body,
            compressed_body: MutableString::init_empty(),
            decoded_body: MutableString::init_empty(),
            ..Default::default()
        }
    }

    /// Start sending a new request head: the one inside a proxy tunnel follows its CONNECT.
    pub(crate) fn rewind_request_head(&mut self) {
        self.request_sent_len = 0;
        self.partial_request_head = Vec::new();
    }

    pub(crate) fn outgoing_body(&self) -> OutgoingBody {
        match self.original_request_body {
            HTTPRequestBody::Bytes(_) if !self.request_body.is_empty() => OutgoingBody::Inline,
            HTTPRequestBody::Stream(_) => OutgoingBody::Streamed,
            HTTPRequestBody::Bytes(_) | HTTPRequestBody::Sendfile(_) => OutgoingBody::None,
        }
    }

    pub(crate) fn is_chunked_encoding(&self) -> bool {
        self.transfer_encoding == Encoding::Chunked
    }

    /// Lets go of the body as it stands: input that isn't decoded yet, the decoder, and output that isn't reported yet.
    pub(crate) fn drop_body(&mut self) {
        self.compressed_body = MutableString::init_empty();
        self.compressed_body_consumed = 0;
        self.decompressor = Decompressor::None;
        self.decoded_body = MutableString::init_empty();
        self.flags.decompress_output_pending = false;
    }

    /// The buffer response body bytes accumulate into. For compressed
    /// responses this is the intermediate `compressed_body`; otherwise it is
    /// the owned `decoded_body`.
    pub(crate) fn get_body_buffer(&mut self) -> &mut MutableString {
        if self.encoding.is_compressed() {
            return &mut self.compressed_body;
        }
        &mut self.decoded_body
    }

    /// Split-borrow `chunked_decoder` and [`get_body_buffer`](Self::get_body_buffer).
    #[inline]
    pub(crate) fn chunked_decoder_and_body_buffer(
        &mut self,
    ) -> (&mut ChunkedDecoder, &mut MutableString) {
        if self.encoding.is_compressed() {
            (&mut self.chunked_decoder, &mut self.compressed_body)
        } else {
            (&mut self.chunked_decoder, &mut self.decoded_body)
        }
    }

    pub(crate) fn declared_length(&self) -> Option<usize> {
        self.content_length.or(self.length_before_trailers)
    }

    pub(crate) fn is_done(&self) -> bool {
        if self.is_chunked_encoding() {
            return self.flags.received_last_chunk;
        }

        if let Some(content_length) = self.content_length {
            return self.total_body_received >= content_length;
        }

        // Content-Type: text/event-stream we should be done only when Close/End/Timeout connection
        self.flags.received_last_chunk
    }

    #[inline]
    pub(crate) fn has_pending_compressed(&self) -> bool {
        self.flags.decompress_output_pending
    }

    fn has_whole_body_to_inflate(&self) -> bool {
        matches!(self.encoding, Encoding::Gzip | Encoding::Deflate)
            && matches!(self.decompressor, Decompressor::None)
            && self.is_done()
    }

    /// What the trailer says, if `body` is all of a gzip body and that much may be allocated on its word.
    fn whole_gzip_len(&self, body: &[u8]) -> Option<usize> {
        let is_whole = self.encoding == Encoding::Gzip && self.has_whole_body_to_inflate();
        gzip_trailer_size(body).filter(|&len| is_whole && len < EXACT_SIZE_INFLATE_MAX)
    }

    /// Of a complete gzip body that is not too long for one pass.
    pub(crate) fn exact_inflated_len(&self) -> Option<usize> {
        self.whole_gzip_len(&self.compressed_body.list)
    }

    /// What is yet to be decompressed, rather more, if the rest of the body is like the start.
    pub(crate) fn likely_len_of_rest(&self) -> Option<usize> {
        let len = (self.declared_length()).filter(|_| !self.is_chunked_encoding())?;
        let likely = len as f32 * (self.compression_ratio? * 1.25 - 0.15);
        Some((likely as usize).saturating_sub(self.total_decompressed))
    }

    /// True when a socket close completes the body rather
    /// than failing it: chunked decoder already in the trailers state, or a
    /// close-delimited response (no Content-Length, no Transfer-Encoding).
    pub(crate) fn is_body_complete_on_close(&self) -> bool {
        if self.is_chunked_encoding() {
            return self.chunked_decoder.has_whole_body();
        }
        self.content_length.is_none() && self.response_stage == HTTPStage::Body
    }

    /// The transport has no more bytes for this body.
    pub(crate) fn end_body(&mut self, end: TransportEnd) {
        if !core::mem::replace(&mut self.flags.received_last_chunk, true) {
            // A chunked body only gets here from inside its trailer section.
            self.flags.was_cut_short = self.is_chunked_encoding()
                || (self.content_length.is_none() && end == TransportEnd::Failed);
        }
    }

    pub(crate) fn decompress_bytes(
        &mut self,
        buffer: &[u8],
        is_final_chunk: bool,
        max_output: usize,
        unfinished: UnfinishedStream,
    ) -> Result<usize, Error> {
        const FIRST_RESERVED_MAX: usize = 2 * 1024 * 1024;

        debug_assert!(self.compressed_body.list.is_empty());
        // A response that declared a Content-Encoding but sent zero body bytes
        // (e.g. an empty chunked gzip response) has nothing to decompress.
        // Running the decompressor anyway makes it report a truncated stream
        // (ZlibError); Node treats this as an empty body.
        if buffer.is_empty() && self.total_body_received == 0 {
            return Ok(0);
        }

        log!("Decompressing {} bytes\n", buffer.len());
        let mut consumed = buffer.len();
        let is_whole = is_final_chunk && self.has_whole_body_to_inflate();
        if is_whole {
            let claimed = self.whole_gzip_len(buffer).filter(|&len| len < max_output);
            let max = claimed.unwrap_or(FIRST_RESERVED_MAX).min(max_output);
            inflate::reserve_for(buffer, claimed.is_some(), &mut self.decoded_body.list, max)?;
        } else if self.decoded_body.list.capacity() == 0 {
            let min = (buffer.len() + buffer.len().div_ceil(2)).clamp(32, FIRST_RESERVED_MAX);
            self.decoded_body.grow_by(min.min(max_output))?;
        }

        let is_done = self.is_done();
        match self.decompressor.decompress_chunk(
            self.encoding,
            buffer,
            &mut self.decoded_body,
            max_output,
            is_done,
            unfinished,
        ) {
            Ok(n) => consumed = n,
            Err(err) => {
                if err != crate::Error::ShortRead {
                    bun_core::pretty_errorln!(
                        "<r><red>Decompression error: {}<r>",
                        bstr::BStr::new(err.name()),
                    );
                    Output::flush();
                    return Err(err);
                }
            }
        }
        if self.flags.was_cut_short
            && self.decoded_body.list.len() < max_output
            && self.decompressor.is_mid_stream()
        {
            return Err(Error::ConnectionClosed);
        }
        // The consumer may keep the allocation.
        let (list, mut exact) = (&mut self.decoded_body.list, Vec::new());
        if is_whole
            && !self.decompressor.is_mid_stream()
            && list.capacity() - list.len() > list.len() / 8
            && exact.try_reserve_exact(list.len()).is_ok()
        {
            exact.extend_from_slice(list);
            *list = exact;
        }

        Ok(consumed)
    }

    /// Decodes `compressed_body` until `decoded_body` holds `max_output` bytes. Returns whether it holds any.
    pub(crate) fn process_body_buffer(
        &mut self,
        is_final_chunk: bool,
        max_output: usize,
        unfinished: UnfinishedStream,
    ) -> Result<bool, Error> {
        if self.encoding.is_compressed() {
            // `decompress_bytes` takes `&mut self`, so the bytes move out first.
            let mut buffer = core::mem::take(&mut self.compressed_body.list);
            let start = self.compressed_body_consumed;
            let len_before = self.decoded_body.list.len();
            let consumed = start
                + self.decompress_bytes(
                    &buffer[start..],
                    is_final_chunk,
                    max_output,
                    unfinished,
                )?;
            self.total_decompressed += self.decoded_body.list.len() - len_before;
            let held = buffer.len() - consumed;
            // A decoder can hold output with no input left (brotli copy command, zstd flush).
            self.flags.decompress_output_pending = self.decoded_body.list.len() >= max_output
                && (held != 0 || self.decompressor.is_mid_stream());
            // Brotli reads up to a window ahead.
            if self.encoding != Encoding::Brotli || !self.flags.decompress_output_pending {
                let read = self.total_body_received.saturating_sub(held).max(1);
                self.compression_ratio = Some(self.total_decompressed as f32 / read as f32);
            }
            // Shifting only once the taken prefix is the larger part moves each byte once.
            if consumed >= held {
                buffer.drain(..consumed);
                self.compressed_body_consumed = 0;
            } else {
                self.compressed_body_consumed = consumed;
            }
            // Retain capacity by returning the allocation to compressed_body.
            self.compressed_body.list = buffer;
        }

        Ok(!self.decoded_body.list.is_empty())
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum TransportEnd {
    Clean,
    Failed,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum HTTPStage {
    Pending,

    /// The `onOpen` callback has been called for the first time.
    Opened,

    Headers,
    Body,
    BodyChunk,
    Done,
    ProxyHandshake,
    ProxyHeaders,
    ProxyBody,
}

// Aliases used by the HTTPClient state machine: `request_stage` /
// `response_stage` are separate fields but share one HTTPStage enum.
pub(crate) type RequestStage = HTTPStage;
pub(crate) type ResponseStage = HTTPStage;
