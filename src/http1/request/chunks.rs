use super::head::{split_run, stray_cr_in_trailers};
use super::{Body, RequestError, RequestParser};
use crate::byte_sets::ABOVE_SPACE;

impl RequestParser {
    pub(super) fn start_chunk(&mut self) {
        (self.body, self.remaining, self.has_size_digit) = (Body::ChunkSize, 0, false);
    }

    /// Takes the next data from `input`. It is empty at the end of the body.
    #[inline(always)]
    pub(super) fn next_chunk<'a>(
        &mut self,
        input: &mut &'a [u8],
        max_trailers_len: usize,
        has_lenient_values: bool,
    ) -> Option<&'a [u8]> {
        if self.body == Body::AfterTrailers {
            self.body = Body::None;
        }
        while let [byte, rest @ ..] = *input {
            match self.body {
                Body::ChunkSize | Body::ChunkExtension | Body::ChunkSizeLf => {
                    *input = self.read_size_line(input);
                    if self.body != Body::ChunkData || self.remaining != 2 {
                        continue;
                    }
                    self.remaining = 0;
                    if let [b'\r', b'\n', rest @ ..] = *input {
                        (self.body, *input) = (Body::AfterTrailers, rest);
                        return Some(&[]);
                    }
                    self.body = Body::Trailers;
                }
                Body::ChunkData => {
                    let data = self.read_data(input);
                    if !data.is_empty() {
                        return Some(data);
                    }
                }
                Body::Trailers => {
                    *input = rest;
                    self.trailers.push(*byte);
                    if self.trailers.len() > max_trailers_len {
                        self.body = Body::Failed(RequestError::TrailersTooLarge);
                    } else if let b"\r\n" | [.., b'\r', b'\n', b'\r', b'\n'] = &*self.trailers {
                        self.body = Body::AfterTrailers;
                        return Some(&[]);
                    } else if *byte == b'\n' && !self.trailers.ends_with(b"\r\n") {
                        self.body = Body::Failed(RequestError::InvalidChunkedEncoding);
                    } else if *byte != b'\n'
                        && let [before @ .., b'\r', _] = &*self.trailers
                    {
                        self.body = Body::Failed(stray_cr_in_trailers(before, has_lenient_values));
                    }
                }
                Body::None
                | Body::Content
                | Body::Tunnel
                | Body::AfterTrailers
                | Body::Failed(_) => break,
            }
        }
        None
    }

    /// The data of the next chunks, while they are complete, have 1 to 31 bytes and have no extension.
    /// The parser is between two chunks before and after.
    #[cold]
    pub(super) fn take_tiny_chunks(&self, input: &mut &[u8]) -> Vec<u8> {
        fn split(input: &[u8]) -> Option<(&[u8], &[u8])> {
            let (high, low, rest) = match input {
                [low, b'\r', b'\n', rest @ ..] => (0, low, rest),
                [b'1', low, b'\r', b'\n', rest @ ..] => (16, low, rest),
                _ => return None,
            };
            let len = high + char::from(*low).to_digit(16)? as usize;
            let (data, rest) = rest.split_at_checked(len).filter(|_| len > 0)?;
            Some((data, rest.strip_prefix(b"\r\n")?))
        }
        let mut joined = Vec::new();
        if self.body == Body::ChunkSize && !self.has_size_digit {
            while let Some((data, rest)) = split(input) {
                joined.extend_from_slice(data);
                *input = rest;
            }
        }
        joined
    }

    fn read_size_line<'a>(&mut self, mut input: &'a [u8]) -> &'a [u8] {
        const INVALID: Body = Body::Failed(RequestError::InvalidChunkedEncoding);

        if self.body == Body::ChunkSize {
            if !self.has_size_digit {
                self.extension_len = 0;
            }
            while let [byte, rest @ ..] = input
                && let Some(digit) = char::from(*byte).to_digit(16)
            {
                if self.remaining >> 54 != 0 {
                    self.body = INVALID;
                    return input;
                }
                self.remaining = (self.remaining << 4) | u64::from(digit);
                self.has_size_digit = true;
                input = rest;
            }
            if let [b';', ..] = input {
                self.body = Body::ChunkExtension;
            }
        }
        if self.body == Body::ChunkExtension {
            let extension;
            (extension, input) = split_run(input, &ABOVE_SPACE);
            self.extension_len += extension.len();
        }
        if self.body != Body::ChunkSizeLf {
            (self.body, input) = match input {
                [] => return input,
                [b'\r', rest @ ..] => (Body::ChunkSizeLf, rest),
                _ => (INVALID, input),
            };
        }
        match (self.body, input) {
            (_, []) => input,
            (Body::ChunkSizeLf, [b'\n', rest @ ..]) if self.has_size_digit => {
                self.body = Body::ChunkData;
                self.remaining += 2;
                rest
            }
            _ => {
                self.body = INVALID;
                input
            }
        }
    }

    /// Data is not delivered if what `input` has of the line end after it is wrong.
    fn read_data<'a>(&mut self, input: &mut &'a [u8]) -> &'a [u8] {
        let split = |bytes: &'a [u8], len: u64| {
            let len = usize::try_from(len).unwrap_or(usize::MAX);
            bytes.split_at_checked(len).unwrap_or((bytes, &[]))
        };
        let (chunk, rest) = split(input, self.remaining);
        let (data, line_end) = split(chunk, self.remaining.saturating_sub(2));
        let expected: &[u8] = if self.remaining == 1 { b"\n" } else { b"\r\n" };
        if !expected.starts_with(line_end) {
            self.body = Body::Failed(RequestError::ChunkTerminatorExpected);
            return &[];
        }
        *input = rest;
        self.remaining -= chunk.len() as u64;
        if self.remaining == 0 {
            self.start_chunk();
        }
        data
    }
}
