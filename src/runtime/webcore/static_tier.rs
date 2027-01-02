//! What `static_tier/natives/StaticWeb.cpp` needs for the types of blobs and for forms, without the engine.
//! The functions that take a global object are for `static_tier/bridge.h`.

use core::ffi::c_void;
use core::ptr::NonNull;
use std::borrow::Cow;

use bun_core::form_data::Encoding;
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _, strings};
use bun_http_types::ETag::HeaderEntryColumns as _;
use bun_http_types::MimeType::{self, MimeType as Mime};
use bun_jsc::webcore_types::{Blob, BlobContentType, BodyFacts, MAX_SIZE};
use bun_jsc::{
    EncodedSliceJsc as _, HeadersRef, JSGlobalObject, JSValue, JsResult, bun_string_jsc,
};
use bun_resolver::data_url::DataURL;
use bun_url::form_urlencoded;

use super::blob::store::{Data, mime_from_path_ext};
use super::body::{BodyMixin, BodySourceHandle, Value, ValueError};
use super::form_data::for_each_multipart_entry;
use super::node_types::PathOrFileDescriptor;
use super::{BlobExt as _, EncodingLabel, ReadableStream, Request, Response, TextDecoder};

/// Bytes that outlive the call, and that nothing changes during it.
#[repr(C)]
pub(crate) struct Lent {
    data: NonNull<u8>,
    length: usize,
}

impl Lent {
    pub(crate) fn bytes(&self) -> &[u8] {
        // SAFETY: C++ makes one from a live span of this many bytes.
        unsafe { core::slice::from_raw_parts(self.data.as_ptr(), self.length) }
    }
}

/// A flat list of results. Texts are UTF-8.
#[repr(C)]
pub(crate) struct Results {
    list: *mut c_void,
    number: extern "C" fn(*mut c_void, usize),
    text: extern "C" fn(*mut c_void, *const u8, usize),
    bytes: extern "C" fn(*mut c_void, *const u8, usize),
    units: extern "C" fn(*mut c_void, *const u16, usize),
    /// Like `bytes`, but it may overwrite them.
    spent_bytes: extern "C" fn(*mut c_void, *mut u8, usize),
}

impl Results {
    pub(crate) fn buffer(&self, bytes: &[u8]) {
        (self.bytes)(self.list, bytes.as_ptr(), bytes.len());
    }

    fn number(&self, number: impl Into<usize>) {
        (self.number)(self.list, number.into());
    }
    pub(crate) fn text(&self, text: &[u8]) {
        (self.text)(self.list, text.as_ptr(), text.len());
    }
    fn content_type(&self, content_type: &BlobContentType) {
        self.spelled_type(
            content_type.given(),
            content_type.as_slice(),
            content_type.is_owned(),
        );
    }
    fn spelled_type(&self, given: &[u8], header: &[u8], is_custom: bool) {
        self.text(given);
        self.text(header);
        self.number(is_custom);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__typeOfText(text: &Lent, is_header: bool, out: &Results) {
    out.content_type(&match is_header {
        true => BlobContentType::from_mime(&Mime::init(text.bytes())),
        false => BlobContentType::from_script(text.bytes()),
    });
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__typeOfPath(path: &Lent, out: &Results) {
    let mime = mime_from_path_ext(path.bytes()).unwrap_or(MimeType::OTHER);
    out.text(&mime.value);
}

/// Whether the type is that of a form. One with parts has its boundary as the result.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__formEncoding(content_type: &Lent, out: &Results) -> bool {
    // That is still too long for the parser.
    const MAX_BOUNDARY: usize = 256;
    let encoding = Encoding::get_up_to(content_type.bytes(), MAX_BOUNDARY);
    if let Some(Encoding::Multipart(boundary)) = &encoding {
        out.text(boundary);
    }
    encoding.is_some()
}

/// Names and values. False if there is no memory.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__formPairs(input: &Lent, out: &Results) -> bool {
    let Ok(query) = WTFString::try_from_utf8(strings::without_utf8_bom(input.bytes())) else {
        return false;
    };
    form_urlencoded::parse(query.to_encoded_slice(), |name, value| {
        out.text(name.to_encoded_slice().to_utf8().slice());
        out.text(value.to_encoded_slice().to_utf8().slice());
        Ok(())
    })
    .is_ok()
}

/// For each entry: its name, the start and the length of its value, and whether it is a file.
/// For a file, also its name, its type and whether that was set. If false, the last result says what is wrong.
/// That is 0 for a lack of memory.
/// Of a form with very many it gives the first, and then where the form ends. The rest begins behind the last value.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__formParts(input: &Lent, boundary: &Lent, out: &Results) -> bool {
    const MAX_ENTRIES: usize = 2048;
    let (mut count, mut lacks_memory) = (0, false);
    let result = for_each_multipart_entry(
        input.bytes(),
        boundary.bytes(),
        &mut (),
        |(), name, field, input| {
            count += 1;
            if count > MAX_ENTRIES {
                return Err(bun_jsc::JsError::OutOfMemory);
            }
            out.text(name.slice(input));
            out.number(field.value.as_ptr().addr() - input.as_ptr().addr());
            out.number(field.value.len());
            out.number(field.filename.is_some());
            if let Some(filename) = &field.filename {
                let filename = filename.slice(input);
                let (given, mut declared) = (field.content_type.slice(input), Vec::new());
                if declared.try_reserve_exact(given.len()).is_err() {
                    lacks_memory = true;
                    return Err(bun_jsc::JsError::OutOfMemory);
                }
                declared.extend(given.iter().map(u8::to_ascii_lowercase));
                out.text(filename);
                if let Some((other, was_set)) = field.other_type_of_file(filename, &declared) {
                    out.content_type(&other);
                    out.number(was_set);
                } else {
                    out.spelled_type(&declared, &declared, true);
                    out.number(true);
                }
            }
            Ok(())
        },
    );
    if lacks_memory {
        out.number(0usize);
        return false;
    }
    if count > MAX_ENTRIES {
        let last = [b"--", boundary.bytes(), b"--"].concat();
        if let Some(at) = strings::last_index_of(input.bytes(), &last) {
            out.number(at + last.len());
            return true;
        }
    }
    result
        .inspect_err(|error| out.text(error.name().as_bytes()))
        .is_ok()
}

/// Nothing if a TextDecoder cannot have it.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__encodingOfLabel(label: &Lent, out: &Results) {
    use bun_removable_features::{Feature, is_removed};
    if let Some(encoding) = EncodingLabel::which(label.bytes())
        && encoding != EncodingLabel::Replacement
        && !is_removed(Feature::LegacyEncodings)
    {
        out.text(encoding.get_label());
    }
}

struct Decoder {
    now: encoding_rs::Decoder,
    /// As it was before the last step, for whose text there may be no room.
    before: encoding_rs::Decoder,
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__decoderOpen(label: &Lent) -> Option<Box<Decoder>> {
    let encoding = EncodingLabel::which(label.bytes())?.encoding_rs();
    Some(Box::new(Decoder {
        now: encoding.new_decoder_without_bom_handling(),
        before: encoding.new_decoder_without_bom_handling(),
    }))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__decoderClose(decoder: Option<Box<Decoder>>) {
    drop(decoder);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__decoderUndo(decoder: &mut Decoder) {
    core::mem::swap(&mut decoder.now, &mut decoder.before);
}

/// Gives nothing for invalid data. False if there is no memory.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__decoderStep(
    decoder: &mut Decoder,
    input: &Lent,
    is_fatal: bool,
    is_last: bool,
    out: &Results,
) -> bool {
    const { assert!(!core::mem::needs_drop::<encoding_rs::Decoder>()) };
    // SAFETY: It is not `Clone`, but has only numbers and references to static tables.
    decoder.before = unsafe { core::ptr::read(&raw const decoder.now) };
    let decoder = &mut decoder.now;
    let units = if is_last {
        TextDecoder::decode_with_encoding_rs::<true>(is_fatal, decoder, input.bytes())
    } else {
        TextDecoder::decode_with_encoding_rs::<false>(is_fatal, decoder, input.bytes())
    };
    if let Ok(units) = &units {
        (out.units)(out.list, units.as_ptr(), units.len());
    }
    !matches!(units, Err(strings::ToUTF16Error::OutOfMemory))
}

/// Its type and its bytes, or nothing. False if there is no memory.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__contentOfDataURL(href: &Lent, out: &Results) -> bool {
    let Ok(Some(url)) = DataURL::parse(href.bytes()) else {
        return true;
    };
    let body = match url.body_for_fetch() {
        Ok(Some(body)) => body,
        other => return other.is_ok(),
    };
    let Ok(mime_type) = url.mime_type_for_fetch() else {
        return false;
    };
    out.text(&mime_type);
    match body {
        Cow::Borrowed(body) => out.buffer(body),
        Cow::Owned(mut body) => (out.spent_bytes)(out.list, body.as_mut_ptr(), body.len()),
    }
    true
}

/// What a server needs to know of a Response of the engine, as `runtime/system/enginebodies.js` reads it.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__describeResponse(global: &JSGlobalObject, value: JSValue) -> JSValue {
    bun_jsc::to_js_host_call(global, || describe_response(global, value))
}

/// When a server sends the head of a stream. Until then, a failure reaches `error()`. The same as in `answers.js`.
enum Head {
    AtOnce,
    WithBody,
    Never,
}

fn head_of_stream(response: &Response) -> Head {
    use super::{readable_stream::Source, streams::SourceHandle};
    if matches!(response.get_body_value(), Value::Error(_)) {
        return Head::Never;
    }
    let Some(stream) = response.get_body_readable_stream() else {
        return match response.get_body_value() {
            Value::Locked(it)
                if it
                    .body_source
                    .is_some_and(|it| it.to_source_handle().has_all_input()) =>
            {
                Head::WithBody
            }
            _ => Head::AtOnce,
        };
    };
    let source = stream.source();
    let Source::Bytes(bytes) = source.get() else {
        return Head::AtOnce;
    };
    match bytes.producer.get() {
        _ if bytes.has_pending_error() => Head::Never,
        SourceHandle::HTMLRewriter(_) | SourceHandle::S3DownloadBody(_) => Head::WithBody,
        _ => Head::AtOnce,
    }
}

fn is_embedded_file(blob: &Blob) -> bool {
    let Some(Data::Bytes(bytes)) = blob.store().map(|store| &store.data) else {
        return false;
    };
    blob.size.get() == bytes.len()
        && bun_standalone_graph::Graph::get_ref()
            .is_some_and(|graph| graph.contains_file(&bytes.stored_name))
}

fn describe_response(global: &JSGlobalObject, value: JSValue) -> JsResult<JSValue> {
    let Some(response) = value.as_class_ref::<Response>() else {
        return Ok(JSValue::UNDEFINED);
    };
    response.prepare_headers_for_send(global)?;
    let out = JSValue::create_empty_array(global, 0)?;
    let push_number = |number: f64| out.push(global, JSValue::js_number(number));
    let push_latin1 = |text: &[u8]| out.push(global, EncodedSlice::latin1(text).to_js(global));

    let mut lines = Vec::new();
    if let Some(headers) = response.get_init_headers() {
        let mut list = bun_http_types::ETag::Headers::default();
        headers.append_to(&mut list);
        for (name, value) in (list.entries.items_name().iter()).zip(list.entries.items_value()) {
            for text in [list.as_str(*name), b"\n", list.as_str(*value), b"\n"] {
                lines.extend_from_slice(text);
            }
        }
    }
    push_latin1(&lines)?;
    let headers = response.get_init_headers();
    push_number(headers.map_or(0, |it| it.body_facts().bits()).into())?;

    push_number((head_of_stream(&response) as u8).into())?;

    let body = response.get_body_value();
    // A server does not download a Blob of S3.
    if matches!(body, Value::Empty) || matches!(body, Value::Blob(blob) if blob.is_s3()) {
        push_latin1(b"")?;
    }
    if matches!(body, Value::InternalBlob(_) | Value::WTFStringImpl(_)) {
        *body = Value::Blob(body.use_());
    }
    let blob = match body {
        Value::Blob(blob) if !blob.is_s3() => blob.dupe(),
        _ => return Ok(out),
    };
    out.push(global, blob.dupe().into_js(global))?;
    push_latin1(blob.content_type_slice())?;
    push_number(u8::from(blob.content_type_was_set.get()).into())?;
    push_number(blob.body_facts.get().bits().into())?;
    push_number(u8::from(is_embedded_file(&blob)).into())?;
    push_number(u8::from(blob.charset.get() == bun_core::strings::AsciiStatus::AllAscii).into())?;
    if let Some(Data::File(file)) = blob.store().map(|store| &store.data) {
        match &file.pathlike {
            PathOrFileDescriptor::Fd(fd) => push_number(fd.native().into())?,
            PathOrFileDescriptor::Path(path) => out.push(
                global,
                bun_string_jsc::create_utf8_for_js(global, path.slice())?,
            )?,
        }
        if blob.is_file_slice.get() {
            push_number(blob.offset.get() as f64)?;
            push_number(blob.size.get() as f64)?;
            push_number(u8::from(blob.ends_like_stream.get()).into())?;
            push_number(blob.asked_size.get() as f64)?;
        }
    }
    Ok(out)
}

/// Gives a new Blob, Response, histogram or stream what its constructor does not take. The list is from `runtime/system`.
/// For a Headers, it has the new Response or Request that is to share them.
/// For a new Response or Request, it may instead have the stream of its body, which may be in use,
/// and whether the body has failed with the value that follows.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__amend(
    global: &JSGlobalObject,
    value: JSValue,
    list: JSValue,
) -> JSValue {
    let list = Amendments { global, list };
    bun_jsc::to_js_host_call(global, || {
        if let Some(response) = value.as_class_ref::<Response>() {
            if !list.apply_to_body(&*response)? {
                list.apply_to_response(&response)?;
            }
        } else if let Some(request) = value.as_class_ref::<Request>() {
            list.apply_to_body(&*request)?;
        } else if let Some(blob) = value.as_class_ref::<Blob>() {
            list.apply_to_blob(&blob)?;
            let data = blob.store().map(|store| &store.data);
            return Ok(JSValue::from(matches!(data, Some(Data::File(_)))));
        } else if let Some(histogram) = value.as_class_ref::<crate::node::histogram::Histogram>() {
            let pairs = Amendments {
                global,
                list: list.at(0)?,
            };
            for at in (0..pairs.list.get_length(global)? as u32).step_by(2) {
                histogram.record_repeatedly(pairs.number(at)?, pairs.number(at + 1)?);
            }
        } else if let Some(headers) = HeadersRef::cast(global, value) {
            let owner = list.at(0)?;
            if let Some(response) = owner.as_class_ref::<Response>() {
                response.set_init_headers(Some(headers));
            } else if let Some(request) = owner.as_class_ref::<Request>() {
                request.headers.get_or_init(|| headers);
            }
        } else {
            ReadableStream::set_body_facts(value, list.facts(0)?);
        }
        Ok(value)
    })
}

/// Asks or tells a Blob of a file what has been seen of that. `step` is one of `Seen` in bunfile.js.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__seenOfFile(value: JSValue, step: u8, argument: JSValue) -> f64 {
    let Some(blob) = value.as_class_ref::<Blob>() else {
        return 0.0;
    };
    let Some(Data::File(file)) = blob.store().map(|store| &store.data) else {
        return 0.0;
    };
    let size = blob.size.get() as f64;
    match step {
        1 => super::blob::resolve_file_stat(file),
        2 => file.set_last_modified(argument.get_number().unwrap_or(0.0) as u64),
        3 => return file.max_size() as f64,
        4 => return blob.offset.get() as f64,
        5 => return size,
        6 => {
            let is_same = argument.as_class_ref::<Blob>().is_some_and(|other| {
                matches!(other.store().map(|store| &store.data), Some(Data::File(it)) if core::ptr::eq(it, file))
            });
            return if is_same { size } else { -1.0 };
        }
        7 => {
            super::blob::forget_size_of_file(&blob);
            return 0.0;
        }
        8 => {
            let seen = argument.get_number().unwrap_or(0.0) as u64;
            super::blob::resolve_file_stat(file);
            // It was a regular file, even if it is gone now.
            file.set_stat(file.seekable().map_or(0o100644, |_| file.mode()), seen);
            blob.size.set(seen);
        }
        _ => {}
    }
    file.seekable().map_or(0.0, |_| file.mode().into())
}

/// The stream that the Blob of a descriptor has made. If it has none, it will call `get_stream` for it, unless that is undefined.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__lendStream(
    global: &JSGlobalObject,
    blob: JSValue,
    get_stream: JSValue,
) -> JSValue {
    use crate::generated_bindgen::blob::js_Blob;
    if js_Blob::from_js(&blob).is_none() {
        return JSValue::UNDEFINED;
    }
    match js_Blob::stream_get_cached(blob) {
        Some(made) if !made.is_callable() => return made,
        None if get_stream.is_callable() => js_Blob::stream_set_cached(blob, global, get_stream),
        _ => {}
    }
    JSValue::UNDEFINED
}

struct Amendments<'a> {
    global: &'a JSGlobalObject,
    list: JSValue,
}

impl Amendments<'_> {
    fn at(&self, index: u32) -> JsResult<JSValue> {
        self.list.get_index(self.global, index)
    }
    fn flag(&self, index: u32) -> JsResult<bool> {
        Ok(self.at(index)?.to_boolean())
    }
    fn number(&self, index: u32) -> JsResult<u64> {
        Ok((self.at(index)?.get_number().unwrap_or(0.0) as u64).min(MAX_SIZE))
    }
    fn facts(&self, index: u32) -> JsResult<BodyFacts> {
        Ok(BodyFacts::from_bits_truncate(self.number(index)? as u8))
    }

    /// False unless the list is of a body.
    fn apply_to_body(&self, owner: &impl BodyMixin) -> JsResult<bool> {
        let Some(stream) = ReadableStream::from_js_direct(self.at(0)?) else {
            return Ok(false);
        };
        let value = if self.flag(1)? {
            let error = bun_jsc::strong::Optional::create(self.at(2)?, self.global);
            Value::Error(ValueError::JSValue(error))
        } else {
            Value::from_readable_stream_without_lock_check(stream, self.global)
        };
        *owner.get_body_value() = value;
        owner.check_body_stream_ref(self.global);
        Ok(true)
    }

    fn apply_to_response(&self, response: &Response) -> JsResult<()> {
        let text = response.get_init_status_text().clone();
        response.set_init(response.get_method(), self.number(0)? as u16, text);
        response.set_url(self.at(1)?.to_bun_string(self.global)?);
        response.redirected.set(self.flag(2)?);
        let (of_headers, of_body) = (self.facts(3)?, self.facts(4)?);
        if let Some(headers) = response.get_init_headers() {
            headers.set_body_facts(headers.body_facts() | of_headers);
        }
        let size_hint = self.number(5)?;
        match response.get_body_value() {
            Value::InternalBlob(bytes) => bytes.facts |= of_body,
            Value::Locked(pending) => pending.size_hint = size_hint,
            _ => {}
        }
        Ok(())
    }

    fn apply_to_blob(&self, blob: &Blob) -> JsResult<()> {
        let given = self.at(0)?.to_utf8(self.global)?;
        let (given, is_header) = (given.slice(), self.flag(1)?);
        let known = BlobContentType::from_mime(&Mime::init(given));
        blob.content_type.set(if given.is_empty() {
            BlobContentType::default()
        } else if self.flag(2)? {
            BlobContentType::owned(given)
        } else if is_header && known.as_slice() == given && !known.is_owned() {
            known
        } else if blob.content_type.get().given() == given && is_header {
            blob.content_type.get().clone()
        } else {
            BlobContentType::from_clone(given)
        });
        blob.content_type_was_set.set(self.flag(3)?);
        blob.body_facts.set(self.facts(4)?);
        let (offset, size, is_slice) = (self.number(5)?, self.number(6)?, self.flag(7)?);
        let (ends_like_stream, asked_size, sharer) = (self.flag(8)?, self.number(9)?, self.at(10)?);
        let (mode, file_size) = (self.number(11)?, self.number(12)?);
        let (time, mode_of_clone) = (self.number(13)?, self.number(14)?);
        let sharer = sharer.as_class_ref::<Blob>();
        if let Some(sharer) = &sharer {
            blob.store.set(sharer.store().cloned());
        }
        if let Some(Data::File(file)) = blob.store().map(|store| &store.data) {
            blob.offset.set(offset);
            blob.size.set(size);
            blob.is_file_slice.set(is_slice);
            blob.ends_like_stream.set(ends_like_stream);
            blob.asked_size.set(asked_size);
            if sharer.is_none() && mode != 0 {
                file.set_stat(mode as bun_sys::Mode, file_size);
            }
            if sharer.is_none() && time != bun_jsc::INIT_TIMESTAMP {
                file.set_last_modified(time);
            }
            if mode_of_clone != 0 {
                file.set_mode_seen_by_clone(mode_of_clone as bun_sys::Mode);
            }
        }
        Ok(())
    }
}

/// Whether it is a Request whose body is bytes of its own, as from a socket, or has none to read.
/// The readers decode a string, a Blob and a stream each in their own way.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__hasPlainBody(value: JSValue) -> bool {
    let Some(request) = value.as_class_ref::<Request>() else {
        return false;
    };
    request.get_body_readable_stream().is_none()
        && match request.get_body_value() {
            Value::InternalBlob(_) | Value::Null | Value::Used | Value::Error(_) => true,
            Value::Locked(pending) => matches!(
                pending.body_source,
                Some(BodySourceHandle::ServerRequestBody(_))
            ),
            Value::Blob(_) | Value::WTFStringImpl(_) | Value::Empty => false,
        }
}

/// How many bytes in memory a Blob has, or the files among the `last` entries of a form. Zero for anything else.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__contentSize(value: JSValue, last: usize) -> usize {
    use super::dom_form_data::Value;
    use crate::generated_bindgen::{blob::js_Blob, form_data::js_FormData};
    if let Some(blob) = js_Blob::from_js(&value) {
        return blob.shared_view().len();
    }
    js_FormData::from_js(&value).map_or(0, |form| {
        let entries = form.entry_list();
        let latest = entries.iter().rev().take(last);
        let sizes = latest.map(|(_, value)| match value {
            Value::File(file) => file.blob.shared_view().len(),
            Value::String(_) => 0,
        });
        sizes.sum()
    })
}
