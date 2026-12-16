use bun_core::strings::{self, eql_case_insensitive_ascii_check_length as eql_ignoring_case};

use super::head::BLANKS;
use super::{Request, RequestError, RequestOptions};
use crate::byte_sets::NOT_COMMA;

const MAX_CONTENT_LENGTH_DIGITS: usize = 18;
const MAX_CONTENT_LENGTH: u64 = (1 << 59) - 1;

/// How the body of a request ends (RFC 9112 §6.3).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Framing {
    ContentLength,
    Chunked,
    UntilEof,
    /// llhttp rejects it after the request is dispatched.
    Invalid,
}

#[derive(Default)]
struct TransferEncoding {
    has_empty_field: bool,
    /// The last element, which is empty after a comma, is `chunked`.
    is_chunked: bool,
    has_more_after_chunked: bool,
    has_many_codings: bool,
}

impl TransferEncoding {
    fn of(request: &Request<'_>) -> Option<Self> {
        if !request.may_have(b"transfer-encoding") {
            return None;
        }
        let mut found = None;
        let mut has_coding = false;
        let mut follows_chunked = false;
        for value in request.values(b"transfer-encoding") {
            let this = found.get_or_insert_with(Self::default);
            this.has_empty_field |= value.is_empty();
            let mut list = Some(value);
            while let Some(elements) = list {
                let (element, rest) = elements.split_at(NOT_COMMA.short_prefix_len(elements));
                list = rest.strip_prefix(b",");
                let coding = strings::trim_right(strings::trim_left(element, BLANKS), b" ");
                this.has_more_after_chunked |= follows_chunked;
                follows_chunked = eql_ignoring_case(strings::trim(element, BLANKS), b"chunked");
                this.is_chunked = eql_ignoring_case(coding, b"chunked");
                this.has_many_codings |= has_coding && !coding.is_empty();
                has_coding |= !coding.is_empty();
            }
        }
        found
    }
}

impl<'a> Request<'a> {
    /// The value of the only `Content-Length` field.
    pub(super) fn content_length_field(&self) -> Result<Option<&'a [u8]>, RequestError> {
        let mut values = self.values(b"content-length");
        match values.next() {
            Some([]) => Err(RequestError::EmptyContentLength),
            Some(_) if values.next().is_some() => Err(RequestError::DuplicateContentLength),
            first => Ok(first),
        }
    }

    pub(super) fn decide_framing<const IS_NODE: bool>(
        &mut self,
        has_content_length: bool,
        options: &RequestOptions,
    ) -> Result<Framing, RequestError> {
        let Some(encoding) = TransferEncoding::of(self) else {
            return Ok(Framing::ContentLength);
        };
        let is_lenient = options.has_lenient_transfer_encoding;
        if has_content_length
            || encoding.has_empty_field
            || encoding.has_more_after_chunked && !is_lenient
            || !IS_NODE && (self.is_http_1_0() || encoding.has_many_codings || !encoding.is_chunked)
        {
            return Err(RequestError::InvalidTransferEncoding);
        }
        // https://github.com/nodejs/llhttp/blob/v9.4.1/src/native/http.c#L41-L50
        if !encoding.is_chunked && (self.is_connect() || self.is_upgrade()) {
            self.ends_connection = !self.is_connect();
            return Ok(Framing::ContentLength);
        }
        self.has_transfer_encoding = true;
        Ok(match encoding.is_chunked {
            true => Framing::Chunked,
            false if is_lenient => Framing::UntilEof,
            false => Framing::Invalid,
        })
    }
}

pub(super) fn parse_content_length(value: &[u8]) -> Result<u64, RequestError> {
    if !value.iter().all(u8::is_ascii_digit) {
        return Err(RequestError::InvalidContentLength);
    }
    if value.len() > MAX_CONTENT_LENGTH_DIGITS {
        return Err(RequestError::ContentLengthOverflow);
    }
    let add = |length: u64, digit: &u8| length * 10 + u64::from(digit - b'0');
    match value.iter().fold(0, add) {
        length @ ..=MAX_CONTENT_LENGTH => Ok(length),
        _ => Err(RequestError::ContentLengthOverflow),
    }
}
