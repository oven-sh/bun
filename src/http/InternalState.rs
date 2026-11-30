use crate::Error;
use bun_core::MutableString;
use bun_core::Output;
use bun_http1::{ChunkedDecoder, ResponseParser};

use crate::{
    CertificateInfo, Decompressor, Encoding, HTTPRequestBody, HTTPResponseMetadata,
    UnfinishedStream,
};

bun_core::define_scoped_log!(log, HTTPInternalState, hidden);

/// Bounds the allocation that an untrusted gzip trailer can ask libdeflate's exact-size call for.
pub(crate) const EXACT_SIZE_INFLATE_MAX: usize = 32 * 1024 * 1024;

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
    /// (`connected_url.hostname`: the proxy's when one is configured, else
    /// the post-redirect target). Captured on the HTTP thread at the failure
    /// so the JS side never dereferences the client's borrowed URL buffers.
    pub(crate) dns_hostname: Option<Box<[u8]>>,
    pub(crate) request_stage: HTTPStage,
    pub(crate) response_stage: HTTPStage,
    pub(crate) certificate_info: Option<CertificateInfo>,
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
    pub(crate) is_libdeflate_fast_path_disabled: bool,
    pub(crate) resend_request_body_on_redirect: bool,
    /// Set when the TLS handshake completed but the user-supplied JS
    /// `checkServerIdentity` callback has not yet approved the peer
    /// certificate. While set, `on_writable` must not write any HTTP
    /// application data to the socket and `on_data` must treat incoming
    /// application data as unexpected. Cleared by
    /// `HTTPClient::resume_after_cert_check` once the JS thread reports the
    /// check passed (and implicitly by `InternalState::init()` on every
    /// redirect hop, so each hop re-parks independently).
    pub(crate) is_waiting_for_cert_check: bool,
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
    /// See [`crate::request_trace::Event::Redirect`].
    pub(crate) is_waiting_for_headers: bool,
    pub(crate) traced_head: bool,
    pub(crate) traced_body: bool,
}

impl InternalStateFlags {
    /// Field defaults: `allow_keepalive = true`, rest false.
    const fn new() -> Self {
        Self {
            allow_keepalive: true,
            received_last_chunk: false,
            was_cut_short: false,
            is_libdeflate_fast_path_disabled: false,
            resend_request_body_on_redirect: false,
            is_waiting_for_cert_check: false,
            receive_paused: false,
            body_compressed: false,
            decompress_output_pending: false,
            is_consumer_known: false,
            has_body_ahead_of_failure: false,
            is_waiting_for_headers: false,
            traced_head: false,
            traced_body: false,
        }
    }
}

impl Default for InternalState<'_> {
    fn default() -> Self {
        Self {
            response_parser: ResponseParser::default(),
            metadata: None,
            flags: InternalStateFlags::new(),
            transfer_encoding: Encoding::Identity,
            encoding: Encoding::Identity,
            chunked_decoder: ChunkedDecoder::default(),
            decompressor: Decompressor::None,
            decoded_body: MutableString::init_empty(),
            compressed_body: MutableString::init_empty(),
            compressed_body_consumed: 0,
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

    /// A complete gzip body that is too long for a reader's budget, but not for one `bun_deflate` call.
    pub(crate) fn wants_exact_size_inflate(&self) -> bool {
        bun_core::feature_flags::is_libdeflate_enabled()
            && self.encoding == Encoding::Gzip
            && !self.flags.is_libdeflate_fast_path_disabled
            && matches!(self.decompressor, Decompressor::None)
            && self.is_done()
            && gzip_trailer_size(&self.compressed_body.list).is_some_and(|size| {
                size > crate::http_thread::LIBDEFLATE_SHARED_BUFFER_LEN
                    && size < EXACT_SIZE_INFLATE_MAX
            })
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
        debug_assert!(self.compressed_body.list.is_empty());
        // A response that declared a Content-Encoding but sent zero body bytes
        // (e.g. an empty chunked gzip response) has nothing to decompress.
        // Running the decompressor anyway makes it report a truncated stream
        // (ZlibError); Node treats this as an empty body.
        if buffer.is_empty() && self.total_body_received == 0 {
            return Ok(0);
        }

        let mut still_needs_to_decompress = true;
        let mut consumed = buffer.len();

        if bun_core::feature_flags::is_libdeflate_enabled() {
            // Fast-path: decode in one call

            'libdeflate: {
                use bun_deflate::Output;
                if !(is_final_chunk
                    && !self.flags.is_libdeflate_fast_path_disabled
                    && matches!(self.decompressor, Decompressor::None)
                    && self.encoding.can_use_lib_deflate()
                    && self.is_done())
                {
                    break 'libdeflate;
                }
                let decompress = match self.encoding {
                    Encoding::Gzip => bun_deflate::gunzip,
                    // `bun_deflate` does not read zlib streams.
                    Encoding::Deflate if bun_zlib::inflate::has_zlib_header(buffer) => {
                        break 'libdeflate;
                    }
                    Encoding::Deflate => bun_deflate::inflate,
                    _ => unreachable!(),
                };
                self.flags.is_libdeflate_fast_path_disabled = true;

                log!("Decompressing {} bytes with libdeflate\n", buffer.len());
                let deflater = crate::http_thread().deflater();

                // If we know that the stream is going to be larger than our
                // pre-allocated buffer, then let's dynamically allocate the exact
                // size.
                if self.encoding == Encoding::Gzip
                    && let Some(estimated_size) = gzip_trailer_size(buffer)
                    && estimated_size > crate::http_thread::LIBDEFLATE_SHARED_BUFFER_LEN
                {
                    if estimated_size > max_output {
                        break 'libdeflate;
                    }
                    if estimated_size < EXACT_SIZE_INFLATE_MAX {
                        self.decoded_body.list.clear();
                        // A trailer can lie; the streaming path below allocates only what is really there.
                        if self
                            .decoded_body
                            .list
                            .try_reserve_exact(estimated_size)
                            .is_err()
                        {
                            break 'libdeflate;
                        }
                        let output = Output::Vec {
                            vec: &mut self.decoded_body.list,
                            limit: estimated_size,
                        };
                        // `gunzip` decodes a single gzip member; unconsumed
                        // input means this is a multi-member stream (RFC 1952
                        // §2.2). Let the zlib path handle it.
                        if decompress(buffer, output)
                            .is_ok_and(|result| result.read == buffer.len())
                        {
                            still_needs_to_decompress = false;
                        } else {
                            self.decoded_body.list = Vec::new();
                        }

                        break 'libdeflate;
                    }
                }

                // `gunzip` decodes a single member; unconsumed input means
                // a multi-member gzip stream. Let the zlib path handle it.
                deflater.shared_buffer.clear();
                let output = Output::Vec {
                    vec: &mut deflater.shared_buffer,
                    limit: crate::http_thread::LIBDEFLATE_SHARED_BUFFER_LEN,
                };
                if let Ok(result) = decompress(buffer, output)
                    && result.read == buffer.len()
                {
                    if self
                        .decoded_body
                        .list
                        .try_reserve_exact(result.written)
                        .is_err()
                    {
                        return Err(bun_alloc::AllocError.into());
                    }
                    self.decoded_body
                        .list
                        .extend_from_slice(&deflater.shared_buffer);
                    still_needs_to_decompress = false;
                }
            }
        }

        // Slow path, or brotli: use the .decompressor
        if still_needs_to_decompress {
            log!("Decompressing {} bytes\n", buffer.len());
            if self.decoded_body.list.capacity() == 0 {
                let min = ((buffer.len() as f64) * 1.5)
                    .ceil()
                    .min(1024.0 * 1024.0 * 2.0);
                if let Err(err) = self
                    .decoded_body
                    .grow_by((min as usize).max(32).min(max_output))
                {
                    return Err(err.into());
                }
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
            let consumed = start
                + self.decompress_bytes(
                    &buffer[start..],
                    is_final_chunk,
                    max_output,
                    unfinished,
                )?;
            let held = buffer.len() - consumed;
            // A decoder can hold output with no input left (brotli copy command, zstd flush).
            self.flags.decompress_output_pending = self.decoded_body.list.len() >= max_output
                && (held != 0 || self.decompressor.is_mid_stream());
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
