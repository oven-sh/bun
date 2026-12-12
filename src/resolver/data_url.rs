use bun_core::strings;

struct PercentEncoding;

/// possible errors for decode and encode
#[derive(thiserror::Error, Debug, Clone, Copy, PartialEq, Eq)]
pub enum EncodeError {
    #[error("InvalidCharacter")]
    InvalidCharacter,
    #[error("OutOfMemory")]
    OutOfMemory,
}

/// Error set of [`DataURL::parse`] / [`DataURL::parse_without_check`].
#[derive(thiserror::Error, strum::IntoStaticStr, Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseDataURLError {
    #[error("InvalidDataURL")]
    InvalidDataURL,
}

impl ParseDataURLError {
    /// Returns the error name string.
    pub fn name(self) -> &'static str {
        self.into()
    }
}

/// Error set of [`DataURL::decode_data`]: `EncodeError || error{Base64DecodeError}`.
#[derive(thiserror::Error, strum::IntoStaticStr, Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeDataError {
    #[error("InvalidCharacter")]
    InvalidCharacter,
    #[error("OutOfMemory")]
    OutOfMemory,
    #[error("Base64DecodeError")]
    Base64DecodeError,
}

impl DecodeDataError {
    /// Returns the error name string.
    pub fn name(self) -> &'static str {
        self.into()
    }
}

impl From<EncodeError> for DecodeDataError {
    fn from(e: EncodeError) -> Self {
        match e {
            EncodeError::InvalidCharacter => Self::InvalidCharacter,
            EncodeError::OutOfMemory => Self::OutOfMemory,
        }
    }
}

impl PercentEncoding {
    /// returns true if str starts with a valid path character or a percent encoded octet
    fn is_pchar(str: &[u8]) -> bool {
        debug_assert!(!str.is_empty());
        match str[0] {
            b'a'..=b'z'
            | b'A'..=b'Z'
            | b'0'..=b'9'
            | b'-'
            | b'.'
            | b'_'
            | b'~'
            | b'!'
            | b'$'
            | b'&'
            | b'\''
            | b'('
            | b')'
            | b'*'
            | b'+'
            | b','
            | b';'
            | b'='
            | b':'
            | b'@' => true,
            b'%' => str.len() >= 3 && str[1].is_ascii_hexdigit() && str[2].is_ascii_hexdigit(),
            _ => false,
        }
    }

    /// Replaces percent encoded entities within `path` without throwing an error if other URL unsafe characters are present
    fn decode_unstrict(path: &[u8]) -> Result<Option<Vec<u8>>, EncodeError> {
        Self::decode(path, false)
    }

    fn decode(path: &[u8], strict: bool) -> Result<Option<Vec<u8>>, EncodeError> {
        let mut ret: Option<Vec<u8>> = None;
        // errdefer: `ret` is a Vec — drops automatically on `?` error path
        let mut ret_index: usize = 0;
        let mut i: usize = 0;

        while i < path.len() {
            if path[i] == b'%'
                && path[i..].len() >= 3
                && path[i + 1].is_ascii_hexdigit()
                && path[i + 2].is_ascii_hexdigit()
            {
                if ret.is_none() {
                    let mut buf = vec![0u8; path.len()];
                    buf[..i].copy_from_slice(&path[0..i]);
                    ret = Some(buf);
                    ret_index = i;
                }

                // charToDigit can't fail because the chars are validated earlier
                ret.as_mut().unwrap()[ret_index] =
                    bun_core::fmt::hex_pair_value(path[i + 1], path[i + 2]).unwrap();
                ret_index += 1;
                i += 2;
            } else if path[i] != b'/' && !Self::is_pchar(&path[i..]) && strict {
                return Err(EncodeError::InvalidCharacter);
            } else if let Some(some) = ret.as_mut() {
                some[ret_index] = path[i];
                ret_index += 1;
            }

            i += 1;
        }

        if let Some(mut some) = ret {
            some.truncate(ret_index);
            return Ok(Some(some));
        }
        Ok(None)
    }
}

/// TAB, LF, FF, CR, SPACE (https://infra.spec.whatwg.org/#ascii-whitespace)
const ASCII_WHITESPACE: &[u8] = b"\t\n\x0C\r ";

/// Data: URL processor step 11: `;`, optional spaces, case-insensitive `base64`.
fn strip_base64_marker(mime_type: &[u8]) -> Option<&[u8]> {
    const MARKER: &[u8] = b"base64";
    let (rest, marker) = mime_type.split_at(mime_type.len().checked_sub(MARKER.len())?);
    if !strings::eql_case_insensitive_ascii_check_length(marker, MARKER) {
        return None;
    }
    strings::trim_right(rest, b" ").strip_suffix(b";")
}

/// The `Content-Type` to expose and the decoded body, from [`DataURL::process_for_fetch`].
pub struct FetchDataURL {
    pub mime_type: Vec<u8>,
    pub body: Vec<u8>,
}

// `mime_type`/`data` are slices into the caller-provided `url` string.
// Classified as BORROW_PARAM — struct gets a lifetime parameter.
pub struct DataURL<'a> {
    pub mime_type: &'a [u8],
    pub(crate) data: &'a [u8],
    pub(crate) is_base64: bool,
}

impl<'a> DataURL<'a> {
    pub fn parse(url: &'a [u8]) -> Result<Option<DataURL<'a>>, ParseDataURLError> {
        if !url.starts_with(b"data:") {
            return Ok(None);
        }

        Ok(Some(Self::parse_without_check(url)?))
    }

    /// https://fetch.spec.whatwg.org/#data-url-processor
    pub fn parse_without_check(url: &'a [u8]) -> Result<DataURL<'a>, ParseDataURLError> {
        let comma =
            strings::index_of_char(url, b',').ok_or(ParseDataURLError::InvalidDataURL)? as usize;

        let mut parsed = DataURL {
            mime_type: strings::trim(&url[b"data:".len()..comma], ASCII_WHITESPACE),
            data: &url[comma + 1..url.len()],
            is_base64: false,
        };

        if let Some(mime_type) = strip_base64_marker(parsed.mime_type) {
            parsed.mime_type = mime_type;
            parsed.is_base64 = true;
        }

        Ok(parsed)
    }

    pub fn decode_mime_type(&self) -> bun_http_types::MimeType::MimeType {
        bun_http_types::MimeType::MimeType::init(self.mime_type)
    }

    /// Returns the category of this URL's normalized MIME essence.
    pub fn mime_type_category(&self) -> bun_http_types::MimeType::Category {
        use bun_http_types::MimeType::Category;
        let essence = match strings::index_of_char(self.mime_type, b';') {
            Some(i) => &self.mime_type[..i as usize],
            None => self.mime_type,
        }
        .trim_ascii();
        let mut lowered = [0u8; 64];
        let Some(lowered) = lowered.get_mut(..essence.len()) else {
            return Category::Other;
        };
        lowered.copy_from_slice(essence);
        lowered.make_ascii_lowercase();

        Category::init(lowered)
    }

    /// Returns the runtime loader implied by this URL's MIME essence.
    pub fn loader(&self) -> Option<bun_ast::Loader> {
        use bun_http_types::MimeType::Category;

        match self.mime_type_category() {
            Category::Javascript => Some(bun_ast::Loader::Js),
            Category::Css => Some(bun_ast::Loader::Css),
            Category::Json => Some(bun_ast::Loader::Json),
            _ => None,
        }
    }

    /// Decodes the data from the data URL. Always returns an owned slice.
    pub fn decode_data(&self) -> Result<Vec<u8>, DecodeDataError> {
        // `import` and the bundler also take the URL-safe alphabet.
        self.decode_data_with(|base64| {
            let decoded = bun_base64::decode_alloc(base64).ok()?;
            (decoded.len() == bun_base64::decode_len(base64)).then_some(decoded)
        })
    }

    fn decode_data_with(
        &self,
        decode_base64: impl FnOnce(&[u8]) -> Option<Vec<u8>>,
    ) -> Result<Vec<u8>, DecodeDataError> {
        let percent_decoded_owned: Option<Vec<u8>> = PercentEncoding::decode_unstrict(self.data)?;
        let percent_decoded: &[u8] = percent_decoded_owned.as_deref().unwrap_or(self.data);

        if self.is_base64 {
            return decode_base64(percent_decoded).ok_or(DecodeDataError::Base64DecodeError);
        }

        Ok(percent_decoded.to_vec())
    }

    /// https://fetch.spec.whatwg.org/#data-url-processor; `input` is the serialized URL without its fragment.
    pub fn process_for_fetch(input: &[u8]) -> Option<FetchDataURL> {
        let parsed = DataURL::parse(input).ok()??;
        let body = parsed
            .decode_data_with(|base64| bun_base64::decode_forgiving_alloc(base64).ok())
            .ok()?;

        let mut mime_type = parsed.mime_type;
        let mime_type_buf;
        if mime_type.first() == Some(&b';') {
            mime_type_buf = [b"text/plain".as_slice(), mime_type].concat();
            mime_type = &mime_type_buf;
        }

        Some(FetchDataURL {
            mime_type: bun_http_types::MimeType::serialize_mime_type(mime_type)
                .unwrap_or_else(|| b"text/plain;charset=US-ASCII".to_vec()),
            body,
        })
    }

    /// Returns the shorter of either a base64-encoded or percent-escaped data URL
    pub fn encode_string_as_shortest_data_url(mime_type: &[u8], text: &[u8]) -> Vec<u8> {
        // Calculate base64 version
        let base64_encode_len = bun_base64::encode_len(text);
        let total_base64_encode_len =
            b"data:".len() + mime_type.len() + b";base64,".len() + base64_encode_len;

        'use_base64: {
            let mut counter = CountingBuf { len: 0 };
            let success =
                Self::encode_string_as_percent_escaped_data_url(&mut counter, mime_type, text);
            if !success {
                break 'use_base64;
            }

            if counter.len > total_base64_encode_len {
                break 'use_base64;
            }

            let mut buf: Vec<u8> = Vec::new();
            // errdefer: `buf` drops automatically
            let success2 =
                Self::encode_string_as_percent_escaped_data_url(&mut buf, mime_type, text);
            if !success2 {
                break 'use_base64;
            }
            return buf;
        }

        Self::encode_as_base64_data_url(mime_type, text)
    }

    pub fn encode_as_base64_data_url(mime_type: &[u8], bytes: &[u8]) -> Vec<u8> {
        let mut url = Vec::with_capacity(
            b"data:".len() + mime_type.len() + b";base64,".len() + bun_base64::encode_len(bytes),
        );
        url.extend_from_slice(b"data:");
        url.extend_from_slice(mime_type);
        url.extend_from_slice(b";base64,");
        bun_base64::encode_append(&mut url, bytes);
        url
    }

    /// Vite's `svgToDataURL`, except that invalid UTF-8 is base64-encoded instead of replaced with U+FFFD.
    pub fn encode_svg_as_data_url(svg: &[u8]) -> Vec<u8> {
        const MIME_TYPE: &[u8] = b"image/svg+xml";
        // Vite's `/"[^"']*'[^"]*"|'[^'"]*"[^']*'/`, i.e. a quote, then the other kind, then the first kind again.
        let has_nested_quotes = || {
            let mut quotes = svg.iter().filter(|c| matches!(c, b'"' | b'\''));
            let mut previous = quotes.next();
            while let Some(quote) = quotes.next() {
                if previous.is_some_and(|it| it != quote) && quotes.clone().any(|it| it != quote) {
                    return true;
                }
                previous = Some(quote);
            }
            false
        };
        if !strings::is_valid_utf8(svg)
            || strings::contains(svg, b"<text")
            || strings::contains(svg, b"<foreignObject")
            || has_nested_quotes()
        {
            return Self::encode_as_base64_data_url(MIME_TYPE, svg);
        }

        let text = strings::trim_js_whitespace(svg);
        let mut url = Vec::with_capacity(b"data:,".len() + MIME_TYPE.len() + text.len() * 2);
        url.extend_from_slice(b"data:");
        url.extend_from_slice(MIME_TYPE);
        url.push(b',');
        let mut at = 0;
        while at < text.len() {
            let mut end = at;
            while let len @ 1.. = strings::js_whitespace_len(&text[end..]) {
                end += len;
            }
            if end > at {
                if !(text[at - 1] == b'>' && text[end] == b'<') {
                    url.extend_from_slice(b"%20");
                }
                at = end;
                continue;
            }
            match text[at] {
                b'"' => url.push(b'\''),
                b'%' => url.extend_from_slice(b"%25"),
                b'#' => url.extend_from_slice(b"%23"),
                b'<' => url.extend_from_slice(b"%3c"),
                b'>' => url.extend_from_slice(b"%3e"),
                byte => url.push(byte),
            }
            at += 1;
        }
        url
    }

    pub(crate) fn encode_string_as_percent_escaped_data_url(
        buf: &mut impl DataUrlBuf,
        mime_type: &[u8],
        text: &[u8],
    ) -> bool {
        buf.append_slice(b"data:");
        buf.append_slice(mime_type);
        buf.append(b',');

        // Scan for trailing characters that need to be escaped
        let mut trailing_start = text.len();
        while trailing_start > 0 {
            let c = text[trailing_start - 1];
            if c > 0x20 || c == b'\t' || c == b'\n' || c == b'\r' {
                break;
            }
            trailing_start -= 1;
        }

        if !strings::is_valid_utf8(text) {
            return false;
        }

        let mut i: usize = 0;
        let mut run_start: usize = 0;

        // TODO: vectorize this
        while i < text.len() {
            let first_byte = text[i];

            // Check if we need to escape this character
            let needs_escape = first_byte == b'\t'
                || first_byte == b'\n'
                || first_byte == b'\r'
                || first_byte == b'#'
                || i >= trailing_start
                || (first_byte == b'%'
                    && i + 2 < text.len()
                    && text[i + 1].is_ascii_hexdigit()
                    && text[i + 2].is_ascii_hexdigit());

            if needs_escape {
                if run_start < i {
                    buf.append_slice(&text[run_start..i]);
                }
                let [hi, lo] = bun_core::fmt::hex_byte_upper(first_byte);
                buf.append(b'%');
                buf.append(hi);
                buf.append(lo);
                run_start = i + 1;
            }

            i += strings::wtf8_byte_sequence_length(first_byte) as usize;
        }

        if run_start < text.len() {
            buf.append_slice(&text[run_start..]);
        }

        true
    }
}

/// Abstraction over `Vec<u8>` and `CountingBuf` for
/// `encode_string_as_percent_escaped_data_url`.
pub(crate) trait DataUrlBuf {
    fn append_slice(&mut self, slice: &[u8]);
    fn append(&mut self, c: u8);
}

impl DataUrlBuf for Vec<u8> {
    #[inline]
    fn append_slice(&mut self, slice: &[u8]) {
        self.extend_from_slice(slice);
    }
    #[inline]
    fn append(&mut self, c: u8) {
        self.push(c);
    }
}

#[derive(Default)]
struct CountingBuf {
    len: usize,
}

impl DataUrlBuf for CountingBuf {
    #[inline]
    fn append_slice(&mut self, slice: &[u8]) {
        self.len += slice.len();
    }
    #[inline]
    fn append(&mut self, _: u8) {
        self.len += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Round-trips a data URL produced by `encode_string_as_shortest_data_url`
    /// back through `parse` + `decode_data` and asserts the original bytes.
    fn round_trip(mime_type: &[u8], text: &[u8]) -> DataURL<'static> {
        let url = DataURL::encode_string_as_shortest_data_url(mime_type, text);
        let url: &'static [u8] = Vec::leak(url);
        let parsed = DataURL::parse(url)
            .expect("emitted data URL must parse")
            .expect("emitted data URL must start with data:");
        assert_eq!(parsed.mime_type, mime_type);
        let decoded = parsed.decode_data().expect("emitted data URL must decode");
        assert_eq!(decoded, text);
        parsed
    }

    #[test]
    fn shortest_data_url_percent_path() {
        // Plain ASCII: percent-escaped form is shorter than base64.
        let url = DataURL::encode_string_as_shortest_data_url(b"text/plain", b"hello");
        assert_eq!(url, b"data:text/plain,hello");
        round_trip(b"text/plain", b"hello");
    }

    #[test]
    fn shortest_data_url_base64_fallback_invalid_utf8() {
        // Non-UTF-8 input makes the percent-escape path bail; the fallback
        // must emit a real base64 payload.
        let text: &[u8] = &[0xff, 0xfe, 0x00, 0x01, b'a', 0x80];
        let url = DataURL::encode_string_as_shortest_data_url(b"application/octet-stream", text);
        assert!(url.starts_with(b"data:application/octet-stream;base64,"));
        let parsed = round_trip(b"application/octet-stream", text);
        assert!(parsed.is_base64);
    }

    #[test]
    fn base64_marker_is_case_insensitive_and_space_tolerant() {
        for url in [
            &b"data:text/plain;base64,aGk="[..],
            b"data:text/plain;BASE64,aGk=",
            b"data:text/plain;Base64,aGk=",
            b"data:text/plain; base64,aGk=",
            b"data:text/plain;base64 ,aGk=",
            b"data: text/plain;  bAsE64  ,aGk=",
        ] {
            let parsed = DataURL::parse(url).unwrap().unwrap();
            assert!(parsed.is_base64, "{}", String::from_utf8_lossy(url));
            assert_eq!(parsed.mime_type, b"text/plain");
            assert_eq!(parsed.decode_data().unwrap(), b"hi");
        }

        let parsed = DataURL::parse(b"data:;base64,aGk=").unwrap().unwrap();
        assert!(parsed.is_base64);
        assert_eq!(parsed.mime_type, b"");

        for url in [
            &b"data:text/plain;base64x,aGk="[..],
            b"data:text/plain;charset=base64,aGk=",
            b"data:text/plain base64,aGk=",
            b"data:base64,aGk=",
            b"data:text/plain;base 64,aGk=",
        ] {
            let parsed = DataURL::parse(url).unwrap().unwrap();
            assert!(!parsed.is_base64, "{}", String::from_utf8_lossy(url));
            assert_eq!(parsed.decode_data().unwrap(), b"aGk=");
        }
    }

    #[test]
    fn shortest_data_url_base64_fallback_when_shorter() {
        // Every byte needs escaping (3 bytes each) so base64 (4/3 per byte)
        // wins and the fallback path is taken.
        let text = vec![b'\n'; 96];
        let url = DataURL::encode_string_as_shortest_data_url(b"text/plain", &text);
        assert!(url.starts_with(b"data:text/plain;base64,"));
        // 96 bytes -> 128 base64 chars, no padding.
        assert_eq!(url.len(), b"data:text/plain;base64,".len() + 128);
        let parsed = round_trip(b"text/plain", &text);
        assert!(parsed.is_base64);
    }
}
