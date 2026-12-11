//! HTML `FormData` parsing + JS bridge.

use bun_core::{self, declare_scope, scoped_log};
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _, strings};
use bun_http::MimeType;
use bun_jsc::bindgen::{self, JsBytes, JsHeap};
use bun_jsc::{JSGlobalObject, JSValue, JsClass as _, JsError, JsResult};
use bun_semver::{self, SlicedString};
use bun_url::form_urlencoded;
use std::borrow::Cow;

use crate::generated_bindgen::blob::BlobOrBuildArtifact;
use crate::webcore::Blob;
use crate::webcore::BlobExt as _;
use crate::webcore::blob::BlobContentType;
use crate::webcore::dom_form_data::{DOMFormData, Value};

declare_scope!(FormData, visible);

pub(crate) struct FormData {}

/// What separates the parts of a multipart body. It is never empty.
pub(crate) struct Boundary(Box<[u8]>);

impl Boundary {
    fn new(boundary: Cow<'_, [u8]>) -> Option<Boundary> {
        (!boundary.is_empty()).then(|| Boundary(boundary.into()))
    }
}

impl core::ops::Deref for Boundary {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        &self.0
    }
}

/// The parser that `formData()` runs.
pub(crate) enum Encoding {
    URLEncoded,
    Multipart(Boundary),
}

impl Encoding {
    /// https://fetch.spec.whatwg.org/#dom-body-formdata: the essence of the MIME type of `content_type` chooses.
    pub(crate) fn get(content_type: &[u8]) -> Option<Encoding> {
        let leading = FormType::of(content_type);
        // The name of a form type has no `,`, so only what follows it can make the value a list.
        let unread = match leading {
            Some((_, parameters)) => parameters,
            // Too short for a list with a form type in it.
            None if content_type.len() <= FormType::MULTIPART.len() => return None,
            None => content_type,
        };
        let (form_type, parameters) = if strings::contains_char(unread, b',') {
            FormType::of(MimeType::last_in_list(content_type)?)?
        } else {
            leading?
        };
        match form_type {
            FormType::UrlEncoded => Some(Encoding::URLEncoded),
            FormType::Multipart => {
                let boundary = MimeType::parameter(parameters, b"boundary")?;
                Boundary::new(boundary).map(Encoding::Multipart)
            }
        }
    }
}

enum FormType {
    UrlEncoded,
    Multipart,
}

impl FormType {
    const URL_ENCODED: &[u8] = b"application/x-www-form-urlencoded";
    /// The shorter name of the two.
    const MULTIPART: &[u8] = b"multipart/form-data";

    /// The form type that is the essence of `mime_type`, and what follows it: nothing, or the text from the `;` on.
    fn of(mime_type: &[u8]) -> Option<(FormType, &[u8])> {
        if let Some(parameters) = MimeType::parameters_if_essence(mime_type, Self::URL_ENCODED) {
            return Some((FormType::UrlEncoded, parameters));
        }
        MimeType::parameters_if_essence(mime_type, Self::MULTIPART)
            .map(|parameters| (FormType::Multipart, parameters))
    }
}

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
            Encoding::URLEncoded => to_js_from_url_encoded_data(global, input),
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

/// `FormData.from(input, boundary)`. The parsers read bytes twice, and another thread can write to a buffer.
pub(crate) fn from_bytes<'a>(
    heap: &JsHeap<'a>,
    input: JsBytes<'a>,
    boundary: Option<&[u8]>,
) -> bindgen::Result<'a, JSValue> {
    let bytes = input.get(heap);
    if input.to_js().is_string() {
        return Ok(parse(heap, bytes, boundary)?);
    }
    if boundary.is_none_or(<[u8]>::is_empty) && is_too_long(bytes) {
        return Err(heap.string_too_long());
    }
    Ok(parse(heap, &try_copy(bytes)?, boundary)?)
}

/// Never inlined, so the compiler can't read `bytes` in place of the copy.
#[inline(never)]
fn try_copy(bytes: &[u8]) -> JsResult<Vec<u8>> {
    let mut copy = Vec::new();
    (copy.try_reserve_exact(bytes.len())).map_err(|_| JsError::OutOfMemory)?;
    copy.extend_from_slice(bytes);
    Ok(copy)
}

fn parse(heap: &JsHeap<'_>, input: &[u8], boundary: Option<&[u8]>) -> JsResult<JSValue> {
    let encoding = match boundary.map(Cow::Borrowed).and_then(Boundary::new) {
        Some(boundary) => Encoding::Multipart(boundary),
        None => Encoding::URLEncoded,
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
    parse(heap, input.blob().shared_view(), boundary)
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

fn is_too_long(utf8: &[u8]) -> bool {
    let max = bun_core::String::max_length();
    utf8.len() > max && strings::element_length_utf8_into_utf16(utf8) > max
}

fn decode_utf8(global: &JSGlobalObject, utf8: &[u8]) -> JsResult<WTFString> {
    if is_too_long(utf8) {
        return Err(global.throw_string_too_long());
    }
    WTFString::try_from_utf8(utf8).map_err(|_| global.throw_string_too_long())
}

fn to_js_from_url_encoded_data(global: &JSGlobalObject, input: &[u8]) -> JsResult<JSValue> {
    let decoded;
    let query = if input.len() <= bun_core::String::max_length() && strings::is_all_ascii(input) {
        EncodedSlice::latin1(input)
    } else {
        decoded = decode_utf8(global, input)?;
        decoded.to_encoded_slice()
    };
    let form = DOMFormData::default();
    form_urlencoded::parse(query, |name, value| form.push((name, Value::String(value))))
        .map_err(|_| global.throw_out_of_memory())?;
    Ok(form.to_js(global))
}

pub(crate) fn to_js_from_multipart_data(
    global: &JSGlobalObject,
    input: &[u8],
    boundary: &[u8],
) -> crate::Result<JSValue> {
    let form = DOMFormData::default();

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
            let key = decode_utf8(wrap.global, name.slice(buf))?;

            let value = if field.is_file {
                let filename_str = field.filename.slice(buf);

                let blob = Blob::try_create(value_str, wrap.global, false)
                    .map_err(|_| wrap.global.throw_out_of_memory())?;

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

                Value::file(blob, decode_utf8(wrap.global, filename_str)?)
            } else {
                // "UTF-8 decode without BOM" skips BOM handling, so a leading U+FEFF is data.
                Value::String(decode_utf8(wrap.global, value_str)?)
            };
            (wrap.form.push((key, value))).map_err(|_| wrap.global.throw_out_of_memory())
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

    Ok(form.to_js(global))
}

pub(crate) fn for_each_multipart_entry<C>(
    input: &[u8],
    boundary: &[u8],
    ctx: &mut C,
    mut iterator: impl FnMut(&mut C, bun_semver::String, &Field<'_>, &[u8]) -> JsResult<()>,
) -> crate::Result<()> {
    let mut slice = input;
    let subslicer = SlicedString::init(input, input);

    let mut buf = [0u8; 76];
    {
        // Hand-rolled `--{boundary}--` formatting — boundary is raw bytes,
        // not guaranteed UTF-8, so avoid `core::fmt`.
        let need = boundary.len() + 4;
        if need > buf.len() {
            return Err(crate::Error::BoundaryIsTooLong);
        }
        buf[..2].copy_from_slice(b"--");
        buf[2..2 + boundary.len()].copy_from_slice(boundary);
        buf[2 + boundary.len()..need].copy_from_slice(b"--");
        let final_boundary = &buf[..need];

        let Some(final_boundary_index) = strings::last_index_of(input, final_boundary) else {
            return Err(crate::Error::MissingFinalBoundary);
        };
        slice = &slice[..final_boundary_index];
    }

    // Hand-rolled `--{boundary}\r\n` formatting (same raw-bytes caveat).
    // Length check already passed above (same `boundary.len() + 4`).
    let sep_len = boundary.len() + 4;
    buf[..2].copy_from_slice(b"--");
    buf[2..2 + boundary.len()].copy_from_slice(boundary);
    buf[2 + boundary.len()..sep_len].copy_from_slice(b"\r\n");
    let separator = &buf[..sep_len];

    let mut splitter = strings::split(slice, separator);
    let _ = splitter.next(); // skip first boundary

    while let Some(chunk) = splitter.next() {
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

        let mut body = remain;
        if body.ends_with(b"\r\n") {
            body = &body[..body.len() - 2];
        }
        field.value = body;
        field.filename = filename.unwrap_or_default();
        field.is_file = is_file;

        iterator(ctx, name, &field, input).map_err(|_| crate::Error::JSError)?;
    }

    Ok(())
}
