use bun_http_types::ETag::StringPointer;
use bun_http_types::parse_content_length_strict;
use bun_ptr::RefPtr;

use crate::Encoding;
use crate::Headers;
use crate::SendFile;
use crate::ThreadSafeStreamBuffer;
use crate::fold_transfer_encoding;

/// Request body payload. Parameterized over `'a` so callers can hand in
/// stack-/arena-borrowed bytes without erasing the lifetime to `&'static`
/// at every `AsyncHTTP::init` call site.
pub enum HTTPRequestBody<'a> {
    /// Borrowed bytes — caller guarantees they outlive the request.
    Bytes(&'a [u8]),
    Sendfile(SendFile),
    Stream(Stream),
}

pub struct Stream {
    pub buffer: Option<RefPtr<ThreadSafeStreamBuffer>>,
    pub ended: bool,
    pub framing: StreamFraming,
}

/// Decided by the producer before the request is queued; the HTTP thread only prints it.
#[derive(Clone, Copy, Default)]
pub enum StreamFraming {
    #[default]
    Chunked,
    /// Caller value (in the client's `header_buf`) to send instead of plain `chunked`.
    TransferEncoding(StringPointer),
    /// The buffer gets exactly this many raw bytes.
    ContentLength(u64),
}

pub struct InvalidFramingHeader<'a> {
    pub name: &'static str,
    pub value: &'a [u8],
}

impl StreamFraming {
    /// `Transfer-Encoding` ending in `chunked` wins, else `Content-Length`, else plain `chunked`.
    pub fn for_body(headers: &Headers) -> Result<StreamFraming, InvalidFramingHeader<'_>> {
        let content_length = headers
            .get(b"content-length")
            .map(|value| {
                parse_content_length_strict(value).ok_or(InvalidFramingHeader {
                    name: "Content-Length",
                    value,
                })
            })
            .transpose()?;
        let Some(transfer_encoding) = headers.get_pointer(b"transfer-encoding") else {
            return Ok(content_length.map_or(Self::Chunked, Self::ContentLength));
        };
        let value = headers.as_str(transfer_encoding);
        let mut coding = Encoding::Identity;
        if fold_transfer_encoding(value, &mut coding).is_err() || coding != Encoding::Chunked {
            return Err(InvalidFramingHeader {
                name: "Transfer-Encoding",
                value,
            });
        }
        Ok(Self::TransferEncoding(transfer_encoding))
    }

    /// An upgrade request's stream is the tunnel, not a body: nothing is validated.
    pub fn for_upgrade(headers: &Headers) -> StreamFraming {
        headers
            .get(b"content-length")
            .and_then(parse_content_length_strict)
            .map_or(Self::Chunked, Self::ContentLength)
    }

    pub fn content_length(self) -> Option<u64> {
        match self {
            Self::ContentLength(length) => Some(length),
            Self::Chunked | Self::TransferEncoding(_) => None,
        }
    }
}

impl<'a> HTTPRequestBody<'a> {
    pub(crate) fn is_stream(&self) -> bool {
        matches!(self, HTTPRequestBody::Stream(_))
    }

    /// Borrow the in-memory byte payload, if any. `Sendfile` / `Stream` have no
    /// contiguous slice and return `b""` (callers branch on the variant before
    /// reaching for this).
    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            HTTPRequestBody::Bytes(bytes) => bytes,
            _ => b"",
        }
    }

    pub(crate) fn len(&self) -> usize {
        match self {
            HTTPRequestBody::Bytes(bytes) => bytes.len(),
            HTTPRequestBody::Sendfile(sendfile) => sendfile.content_size,
            // unknown amounts
            HTTPRequestBody::Stream(_) => usize::MAX,
        }
    }
}
