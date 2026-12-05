//! HTML `FormData` parsing + JS bridge.

use bun_core::{self, declare_scope, scoped_log};
use bun_core::{EncodedSlice, strings};
use bun_http::MimeType;
use bun_jsc::bindgen::JsHeap;
use bun_jsc::{DOMFormData, JSGlobalObject, JSValue, JsError, JsResult};
use bun_semver::{self, SlicedString};
use core::ffi::c_void;

use crate::generated_bindgen::blob::BlobOrBuildArtifact;
use crate::webcore::Blob;
use crate::webcore::BlobExt as _;
use crate::webcore::blob::BlobContentType;

declare_scope!(FormData, visible);

pub(crate) struct FormData {}

pub(crate) use bun_core::form_data::Encoding;

/// Raw slice into the input buffer. Not using `bun.Semver.String` because
/// file bodies are binary data that can contain null bytes, which
/// Semver.String's inline storage treats as terminators.
pub(crate) struct Field<'a> {
    /// Borrows into the caller-owned input buffer (binary body slice).
    pub value: &'a [u8],
    pub(crate) filename: bun_semver::String,
    pub(crate) content_type: bun_semver::String,
    pub(crate) is_file: bool,
    pub(crate) zero_count: u8,
}

impl Default for Field<'_> {
    fn default() -> Self {
        Field {
            value: b"",
            filename: bun_semver::String::default(),
            content_type: bun_semver::String::default(),
            is_file: false,
            zero_count: 0,
        }
    }
}

impl FormData {
    /// Throws `ERR_FORMDATA_PARSE_ERROR` if `input` can't be parsed.
    pub(crate) fn to_js(
        global: &JSGlobalObject,
        input: &[u8],
        encoding: &Encoding,
    ) -> JsResult<JSValue> {
        match encoding {
            Encoding::URLEncoded => {
                let query = EncodedSlice::utf8(strings::without_utf8_bom(input));
                DOMFormData::create_from_url_query(global, &query)
            }
            Encoding::Multipart(boundary) => to_js_from_multipart_data(global, input, boundary)
                .map_err(|err| match err {
                    crate::Error::JSError => JsError::Thrown,
                    err => global
                        .err(
                            bun_jsc::ErrorCode::FORMDATA_PARSE_ERROR,
                            format_args!("FormData parse error {}", err.name()),
                        )
                        .throw(),
                }),
        }
    }
}

/// `FormData.from(input, boundary)`
pub(crate) fn from_bytes(
    heap: &JsHeap<'_>,
    input: &[u8],
    boundary: Option<&[u8]>,
) -> JsResult<JSValue> {
    let encoding = match boundary {
        Some(boundary) if !boundary.is_empty() => Encoding::Multipart(Box::from(boundary)),
        _ => Encoding::URLEncoded,
    };
    // SAFETY: parsing runs no JavaScript, and nor does making the `FormData` or appending to it. An append that throws
    // ends the parse.
    let global = unsafe { heap.global() };

    FormData::to_js(global, input, &encoding)
}

pub(crate) fn from_blob(
    heap: &JsHeap<'_>,
    input: BlobOrBuildArtifact<'_>,
    boundary: Option<&[u8]>,
) -> JsResult<JSValue> {
    from_bytes(heap, input.blob().shared_view(), boundary)
}

fn essence(mime_type: &[u8]) -> &[u8] {
    let end = strings::index_of_char_usize(mime_type, b';').unwrap_or(mime_type.len());
    strings::trim(&mime_type[..end], b" \t")
}

/// Whether `declared` says what `text/javascript;charset=utf-8` says.
fn is_utf8_javascript(declared: &[u8]) -> bool {
    let essence = essence(declared);
    let parameters = declared.strip_prefix(essence).unwrap_or(declared);
    matches!(
        (essence.strip_prefix(b"text/")).or_else(|| essence.strip_prefix(b"application/")),
        Some(b"javascript" | b"x-javascript" | b"ecmascript" | b"x-ecmascript")
    ) && matches!(
        strings::trim(parameters, b"; \t"),
        b"" | b"charset=utf-8" | b"charset=\"utf-8\""
    )
}

/// The type of a name that a browser would run. `.html`, `a.html.`, `a.html::$DATA` and `a.html?` can all end up as one.
fn executable_type(filename: &[u8]) -> Option<MimeType::MimeType> {
    let name = strings::trim_right(filename, b". /\\");
    let extension = &name[strings::last_index_of_char(name, b'.')? + 1..];
    let len = extension
        .iter()
        .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'~'))
        .count();
    let extension = extension[..len].to_ascii_lowercase();
    match &extension[..] {
        b"html" | b"htm" | b"shtml" | b"xhtml" | b"xht" | b"svg" | b"svgz" | b"xml" | b"xsl"
        | b"xslt" | b"js" | b"mjs" | b"cjs" => MimeType::by_extension_no_default(&extension),
        _ => None,
    }
}

/// The type of a file part, if it isn't the one of its `Content-Type`. Node always takes that one.
fn type_over_declared(
    filename: &[u8],
    declared: &[u8],
    bytes: &[u8],
) -> Option<MimeType::MimeType> {
    match essence(declared) {
        // What a client sends for a type it doesn't know.
        b"" | b"application/octet-stream" => (bun_paths::extension(filename).strip_prefix(b"."))
            .and_then(MimeType::by_extension_no_default)
            .or_else(|| executable_type(filename))
            .or_else(|| MimeType::sniff(bytes)),
        declared => executable_type(filename).filter(|named| match essence(&named.value) {
            b"application/xml" if matches!(declared, b"text/xml" | b"image/svg+xml") => false,
            b"application/xml" if declared.starts_with(b"application/") => {
                !declared.ends_with(b"xml")
            }
            named => named != declared,
        }),
    }
}

pub(crate) fn to_js_from_multipart_data(
    global: &JSGlobalObject,
    input: &[u8],
    boundary: &[u8],
) -> crate::Result<JSValue> {
    let form_data_value = DOMFormData::create(global);
    form_data_value.ensure_still_alive();
    let Some(form) = DOMFormData::from_js(&form_data_value) else {
        scoped_log!(FormData, "failed to create DOMFormData.fromJS");
        return Err(crate::Error::FailedToParseMultipartData);
    };

    struct Wrapper<'a> {
        global: &'a JSGlobalObject,
        form: &'a DOMFormData,
    }

    impl<'a> Wrapper<'a> {
        fn on_entry(
            wrap: &mut Self,
            name: bun_semver::String,
            field: &Field<'_>,
            buf: &[u8],
        ) -> JsResult<()> {
            let value_str: &[u8] = field.value;
            let key = EncodedSlice::utf8(name.slice(buf));

            if field.is_file {
                let filename_str = field.filename.slice(buf);

                let mut blob = Blob::try_create(value_str, wrap.global, false)
                    .map_err(|_| wrap.global.throw_out_of_memory())?;
                let filename = EncodedSlice::utf8(filename_str);

                let mut declared = field.content_type.slice(buf).to_ascii_lowercase();
                // A browser takes the last type of `image/png;, text/html`. `codecs=vp8,opus` is one type.
                if strings::index_of_char_usize(&declared, b',')
                    .is_some_and(|comma| strings::contains_char(&declared[comma..], b'/'))
                {
                    declared.clear();
                }
                if let Some(mime) = type_over_declared(filename_str, &declared, value_str) {
                    blob.content_type_was_set.set(
                        essence(&mime.value) == b"text/javascript" && is_utf8_javascript(&declared),
                    );
                    blob.content_type.set(BlobContentType::from(mime));
                } else if !declared.is_empty() {
                    blob.content_type
                        .set(BlobContentType::Owned(declared.into()));
                    blob.content_type_was_set.set(true);
                }

                wrap.form.append_blob(
                    wrap.global,
                    &key,
                    (&raw mut blob).cast::<c_void>(),
                    &filename,
                )
            } else {
                // "UTF-8 decode without BOM" skips BOM handling, so a leading U+FEFF is data.
                let value = EncodedSlice::utf8(value_str);
                wrap.form.append(wrap.global, &key, &value)
            }
        }
    }

    {
        let mut wrap = Wrapper {
            global,
            form: &form,
        };

        if let Err(e) = for_each_multipart_entry(input, boundary, &mut wrap, Wrapper::on_entry) {
            scoped_log!(FormData, "failed to parse multipart data");
            return Err(e);
        }
    }

    Ok(form_data_value)
}

/// A line that starts with `--boundary` (RFC 2046 §5.1.1).
enum BoundaryLine {
    /// `--boundary`, optional spaces or tabs, CRLF. Holds the index of that CRLF.
    Delimiter(usize),
    /// `--boundary--`: the close delimiter. Holds the index after it.
    Close(usize),
}

enum Walk {
    /// Before the opening delimiter.
    Opening,
    /// In a part. `line_end` is the CRLF that ends the delimiter line above it.
    Part { line_end: usize },
    /// After the close delimiter.
    Closed,
}

/// The parts of a multipart body in one forward pass. The first close delimiter ends the body.
struct Parts<'a> {
    input: &'a [u8],
    /// `\r\n--{boundary}`: the CRLF in front of a boundary line belongs to that line.
    line: [u8; 76],
    line_len: usize,
    walk: Walk,
}

impl<'a> Parts<'a> {
    fn new(input: &'a [u8], boundary: &[u8]) -> crate::Result<Self> {
        let mut line = [0u8; 76];
        let line_len = boundary.len() + 4;
        if line_len > line.len() {
            return Err(crate::Error::BoundaryIsTooLong);
        }
        line[..4].copy_from_slice(b"\r\n--");
        line[4..line_len].copy_from_slice(boundary);
        Ok(Self {
            input,
            line,
            line_len,
            walk: Walk::Opening,
        })
    }

    /// Reads what follows a `--boundary` at index `after`. `None`: the line is not a boundary line.
    fn boundary_line(&self, after: usize) -> Option<BoundaryLine> {
        let rest = &self.input[after..];
        if rest.starts_with(b"--") {
            return Some(BoundaryLine::Close(after + 2));
        }
        let line_end = strings::trim_left(rest, b" \t");
        line_end
            .starts_with(b"\r\n")
            .then_some(BoundaryLine::Delimiter(self.input.len() - line_end.len()))
    }

    /// The next boundary line from `from` on, with the index of the CRLF in front of it.
    fn next_boundary_line(&self, mut from: usize) -> crate::Result<(usize, BoundaryLine)> {
        let needle = &self.line[..self.line_len];
        loop {
            let found = strings::index_of(&self.input[from..], needle);
            let line = from + found.ok_or(crate::Error::MissingFinalBoundary)?;
            match self.boundary_line(line + needle.len()) {
                Some(boundary_line) => return Ok((line, boundary_line)),
                // Past the CRLF only: a boundary that holds a CR lets the next line start inside this hit.
                None => from = line + 2,
            }
        }
    }

    /// The CRLF that ends the opening delimiter line. `None`: the body closes before any part.
    fn open(&self) -> crate::Result<Option<usize>> {
        let dash_boundary = &self.line[2..self.line_len];
        // The first boundary line, wherever it starts. Most bodies start with it.
        let mut at = 0;
        let first = loop {
            if !self.input[at..].starts_with(dash_boundary) {
                let found = strings::index_of(&self.input[at..], dash_boundary);
                at += found.ok_or(crate::Error::MissingFinalBoundary)?;
            }
            match self.boundary_line(at + dash_boundary.len()) {
                Some(boundary_line) => break boundary_line,
                None => at += 1,
            }
        };
        // Not at a line start: read as preamble, the part below it would be dropped without an error.
        if at != 0 && !self.input[..at].ends_with(b"\r\n") {
            return Err(crate::Error::BoundaryNotAtLineStart);
        }

        match first {
            BoundaryLine::Delimiter(line_end) => Ok(Some(line_end)),
            BoundaryLine::Close(after) => {
                // With no part above it, the close delimiter must be the whole line.
                let rest = strings::trim_left(&self.input[after..], b" \t");
                if rest.is_empty() || rest.starts_with(b"\r\n") {
                    Ok(None)
                } else {
                    Err(crate::Error::MissingFinalBoundary)
                }
            }
        }
    }

    /// The next part (headers, blank line, value), or `None` at the close delimiter.
    fn next(&mut self) -> crate::Result<Option<&'a [u8]>> {
        let line_end = match self.walk {
            Walk::Closed => return Ok(None),
            Walk::Part { line_end } => line_end,
            Walk::Opening => match self.open()? {
                Some(line_end) => line_end,
                None => {
                    self.walk = Walk::Closed;
                    return Ok(None);
                }
            },
        };
        // From the CRLF that ends the delimiter line: a boundary line directly below it counts too.
        let (line, boundary_line) = self.next_boundary_line(line_end)?;
        self.walk = match boundary_line {
            BoundaryLine::Delimiter(line_end) => Walk::Part { line_end },
            BoundaryLine::Close(_) => Walk::Closed,
        };
        // `None`: the two boundary lines share one CRLF, with no part between.
        let part = self.input.get(line_end + 2..line);
        part.map(Some).ok_or(crate::Error::IsMissingHeaderEnd)
    }
}

pub(crate) fn for_each_multipart_entry<C>(
    input: &[u8],
    boundary: &[u8],
    ctx: &mut C,
    mut iterator: impl FnMut(&mut C, bun_semver::String, &Field<'_>, &[u8]) -> JsResult<()>,
) -> crate::Result<()> {
    let subslicer = SlicedString::init(input, input);
    let mut parts = Parts::new(input, boundary)?;

    while let Some(chunk) = parts.next()? {
        let mut remain = chunk;
        let header_end =
            strings::index_of(remain, b"\r\n\r\n").ok_or(crate::Error::IsMissingHeaderEnd)?;
        let header = &remain[..header_end + 2];
        remain = &remain[header_end + 4..];

        let mut field = Field::default();
        let mut name = bun_semver::String::default();
        let mut filename: Option<bun_semver::String> = None;
        let mut header_chunk = header;
        let mut is_file = false;
        while !header_chunk.is_empty() {
            let line_end = strings::index_of(header_chunk, b"\r\n")
                .ok_or(crate::Error::IsMissingHeaderLineEnd)?;
            let line = &header_chunk[..line_end];
            header_chunk = &header_chunk[line_end + 2..];
            let colon =
                strings::index_of(line, b":").ok_or(crate::Error::IsMissingHeaderColonSeparator)?;

            let key = &line[..colon];
            let mut value: &[u8] = if line.len() > colon + 1 {
                &line[colon + 1..]
            } else {
                b""
            };
            if strings::eql_case_insensitive_ascii(key, b"content-disposition", true) {
                // OWS after the colon is SP or HTAB (RFC 9112 §5.6.3); the
                // disposition type is a case-insensitive token (RFC 2183 §2).
                value = strings::trim(value, b" \t");
                if strings::starts_with_case_insensitive_ascii(value, b"form-data;") {
                    value = &value[b"form-data;".len()..];
                    value = strings::trim(value, b" \t");
                }

                while let Some(eql_start) = strings::index_of(value, b"=") {
                    let eql_key = strings::trim(&value[..eql_start], b" \t;");
                    value = &value[eql_start + 1..];
                    if value.starts_with(b"\"") {
                        value = &value[1..];
                    }

                    let mut field_value = value;
                    {
                        let mut i: usize = 0;
                        while i < field_value.len() {
                            match field_value[i] {
                                b'"' => {
                                    field_value = &field_value[..i];
                                    break;
                                }
                                b'\\' => {
                                    i += (field_value.len() > i + 1 && field_value[i + 1] == b'"')
                                        as usize;
                                }
                                // the spec requires a end quote, but some browsers don't send it
                                _ => {}
                            }
                            i += 1;
                        }
                        value = &value[(i + 1).min(value.len())..];
                    }

                    if strings::eql_case_insensitive_ascii(eql_key, b"name", true) {
                        name = subslicer.sub(field_value).value();
                    } else if strings::eql_case_insensitive_ascii(eql_key, b"filename", true) {
                        filename = Some(subslicer.sub(field_value).value());
                        is_file = true;
                    }

                    if !name.is_empty() && filename.is_some() {
                        break;
                    }

                    if let Some(semi_start) = strings::index_of_char(value, b';') {
                        value = &value[semi_start as usize + 1..];
                    } else {
                        break;
                    }
                }
            } else if !value.is_empty()
                && field.content_type.is_empty()
                && strings::eql_case_insensitive_ascii(key, b"content-type", true)
            {
                let trimmed = strings::trim(value, b"; \t");
                // Only an exact `\r\n` terminates a header line above, so a bare
                // CR or LF can survive into the value. Reject anything outside
                // printable ASCII so it cannot reach `blob.content_type` and be
                // reflected verbatim into outgoing request headers. HTAB stays
                // allowed: it is valid optional whitespace inside a field value
                // and cannot start a new header line.
                if trimmed
                    .iter()
                    .all(|&b| b == b'\t' || (0x20..=0x7E).contains(&b))
                {
                    field.content_type = subslicer.sub(trimmed).value();
                }
            }
        }

        if name.len() + field.zero_count as usize == 0 {
            continue;
        }

        field.value = remain;
        field.filename = filename.unwrap_or_default();
        field.is_file = is_file;

        iterator(ctx, name, &field, input).map_err(|_| crate::Error::JSError)?;
    }

    Ok(())
}
