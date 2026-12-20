use bun_core::strings;

use crate::Encoding;

/// Iterates comma-separated HTTP header list tokens, trimming OWS and skipping empties.
pub struct HeaderValueIterator<'a> {
    remaining: &'a [u8],
}

impl<'a> HeaderValueIterator<'a> {
    pub fn init(input: &'a [u8]) -> HeaderValueIterator<'a> {
        HeaderValueIterator {
            remaining: strings::trim(input, b" \t"),
        }
    }
}

impl<'a> Iterator for HeaderValueIterator<'a> {
    type Item = &'a [u8];

    fn next(&mut self) -> Option<&'a [u8]> {
        loop {
            while let Some((&b',', rest)) = self.remaining.split_first() {
                self.remaining = rest;
            }
            if self.remaining.is_empty() {
                return None;
            }
            let end = strings::index_of_char(self.remaining, b',')
                .map_or(self.remaining.len(), |i| i as usize);
            let token = strings::trim(&self.remaining[..end], b" \t");
            self.remaining = &self.remaining[end..];
            if !token.is_empty() {
                return Some(token);
            }
        }
    }
}

/// True if the request `Upgrade` header names any protocol other than `h2`/`h2c` (which we ignore).
pub fn upgrade_header_is_not_h2(value: &[u8]) -> bool {
    HeaderValueIterator::init(value)
        .any(|token| !strings::eql_any_case_insensitive_ascii(token, &[b"h2", b"h2c"]))
}

/// True if a comma-separated header value contains `token` (case-insensitive).
pub fn header_has_token(value: &[u8], token: &[u8]) -> bool {
    HeaderValueIterator::init(value)
        .any(|item| strings::eql_case_insensitive_ascii_check_length(item, token))
}

/// RFC 9112 §6.1: `chunked`, if present, must be the final coding. Called once per field line.
pub fn fold_transfer_encoding(value: &[u8], coding: &mut Encoding) -> crate::Result<()> {
    for token in HeaderValueIterator::init(value) {
        if *coding == Encoding::Chunked {
            return Err(crate::Error::UnsupportedTransferEncoding);
        }
        match Encoding::from_token(token) {
            Some(Encoding::Chunked) => *coding = Encoding::Chunked,
            Some(_) => {}
            None => return Err(crate::Error::UnsupportedTransferEncoding),
        }
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ConnectionPersistence {
    Close,
    KeepAlive,
    Unspecified,
}

/// What the value of a `Connection` header asks for. `close` wins over `keep-alive`.
pub fn connection_persistence(value: &[u8]) -> ConnectionPersistence {
    let mut persistence = ConnectionPersistence::Unspecified;
    for token in HeaderValueIterator::init(value) {
        if strings::eql_case_insensitive_ascii_check_length(token, b"close") {
            return ConnectionPersistence::Close;
        }
        if strings::eql_case_insensitive_ascii_check_length(token, b"keep-alive") {
            persistence = ConnectionPersistence::KeepAlive;
        }
    }
    persistence
}
