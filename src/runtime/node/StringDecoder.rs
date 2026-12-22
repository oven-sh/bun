//! `node:string_decoder`. [`splitter`] tells which bytes are ready, and [`transcode`] makes one string of them.
#![forbid(unsafe_code)]

#[path = "string_decoder/splitter.rs"]
mod splitter;
#[path = "string_decoder/transcode.rs"]
mod transcode;

use core::cell::Cell;

use bun_core::EncodedSlice;
use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, JsPayload, JsScope, JsWrapper, Result};
use bun_jsc::js_object::Enumerable;
use bun_jsc::{BuiltinName, ErrorCode, JSArrayBufferView, JSObject, JSString};

use crate::generated_bindgen::string_decoder::{
    StringDecoderEncoding as EncodingName, js_StringDecoder,
};
use crate::node::types::{ENCODING_MAP, Encoding as BufferEncoding};
use splitter::Splitter;

type Text<'a> = JsLocal<'a, JSString>;
type View<'a> = JsLocal<'a, JSArrayBufferView>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Encoding {
    Utf8,
    Utf16le,
    Latin1,
    Ascii,
    Base64,
    Base64url,
    Hex,
}

impl Encoding {
    /// [`BufferEncoding`] has two names that are not for a decoder: "buffer" and "utf16-le".
    #[inline(always)]
    fn named(name: &[u8]) -> Option<Self> {
        let lowercase = ENCODING_MAP.get(name).copied();
        Some(match lowercase.or_else(|| BufferEncoding::from(name))? {
            BufferEncoding::Buffer => return None,
            BufferEncoding::Utf16le if name.eq_ignore_ascii_case(b"utf16-le") => return None,
            BufferEncoding::Utf16le | BufferEncoding::Ucs2 => Self::Utf16le,
            BufferEncoding::Utf8 => Self::Utf8,
            BufferEncoding::Latin1 => Self::Latin1,
            BufferEncoding::Ascii => Self::Ascii,
            BufferEncoding::Base64 => Self::Base64,
            BufferEncoding::Base64url => Self::Base64url,
            BufferEncoding::Hex => Self::Hex,
        })
    }
}

/// A longer chunk is left to what `Buffer#toString` uses, which owns the errors for a string that is too long.
const MAX_FLAT_CHUNK: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Incomplete {
    Hold,
    Flush,
}

pub(crate) struct StringDecoder {
    splitter: Cell<Splitter>,
}

// The object stays in the 32-byte size class, which it would not with the four bytes of an `EncodingName`.
const _: () = assert!(size_of::<StringDecoder>() == 8);

impl StringDecoder {
    #[inline(always)]
    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, encoding: JsLocal<'a>) -> Result<'a, Self> {
        let encoding = if encoding.is_undefined_or_null() {
            Encoding::Utf8
        } else {
            parse_encoding(cx, encoding)?
        };
        Ok(Self {
            splitter: Cell::new(Splitter::new(encoding)),
        })
    }

    /// `StringDecoder.call(this, encoding)` is how iconv-lite, and so body-parser, inherits from it.
    pub(crate) fn call<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let decoder = Self::constructor(cx, encoding)?;
        let encoding = decoder.get_encoding().to_js_string(&cx.heap);
        let decoder = decoder.into_js(&cx.heap).as_value();
        let constructor = js_StringDecoder::get_constructor(cx.global());
        match this.downcast::<JSObject>() {
            Some(this) if this.to_js() != constructor => {
                this.define_or_throw(cx, BuiltinName::encoding, encoding, Enumerable::No)?;
                this.define_or_throw(cx, BuiltinName::decode, decoder, Enumerable::No)?;
                Ok(this)
            }
            _ => Ok(decoder),
        }
    }

    pub(crate) fn get_last_char<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        heap.create_buffer(&self.splitter.get().last_char())
    }

    pub(crate) fn get_last_need(&self) -> u8 {
        self.splitter.get().missing()
    }

    pub(crate) fn get_last_total(&self) -> u8 {
        self.splitter.get().total()
    }

    pub(crate) fn get_encoding(&self) -> EncodingName {
        match self.splitter.get().encoding() {
            Encoding::Utf8 => EncodingName::Utf8,
            Encoding::Utf16le => EncodingName::Utf16le,
            Encoding::Latin1 => EncodingName::Latin1,
            Encoding::Ascii => EncodingName::Ascii,
            Encoding::Base64 => EncodingName::Base64,
            Encoding::Base64url => EncodingName::Base64url,
            Encoding::Hex => EncodingName::Hex,
        }
    }

    #[inline]
    pub(crate) fn write<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        buf: Option<JsLocal<'a>>,
    ) -> Result<'a, Text<'a>> {
        let this = Self::of_receiver(cx, this, "write")?.payload_guard();
        let buf = buf.ok_or_else(|| cx.heap.not_enough_arguments())?;
        if let Some(view) = attached_view(buf) {
            return this.decode_view(&cx.heap, view, 0, Incomplete::Hold);
        }
        buf.as_string().ok_or_else(|| {
            cx.throw_invalid_arg_type(c"buf", c"Buffer, TypedArray, or DataView", buf)
                .into()
        })
    }

    #[inline]
    pub(crate) fn end<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        buf: Option<JsLocal<'a>>,
    ) -> Result<'a, Text<'a>> {
        let this = Self::of_receiver(cx, this, "end")?.payload_guard();
        let heap = &cx.heap;
        match buf {
            Some(buf) => this.decode_view(heap, require_view(heap, buf)?, 0, Incomplete::Flush),
            None if this.get_last_need() == 0 => Ok(heap.empty_string()),
            None => this.decode(heap, &[], Incomplete::Flush),
        }
    }

    pub(crate) fn text<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        buf: JsLocal<'a>,
        offset: Option<JsLocal<'a>>,
    ) -> Result<'a, Text<'a>> {
        let this = Self::of_receiver(cx, this, "text")?.payload_guard();
        let offset = offset.ok_or_else(|| cx.heap.not_enough_arguments())?;
        let view = require_view(&cx.heap, buf)?;
        let offset = match offset.as_int32() {
            Some(offset) => offset,
            None => bun_ast::known_value::to_int32(offset.to_js().to_number(cx.global())?),
        };
        match usize::try_from(offset) {
            Ok(offset) => this.decode_view(&cx.heap, view, offset, Incomplete::Hold),
            Err(_) => Ok(cx.heap.empty_string()),
        }
    }

    #[inline(always)]
    fn of_receiver<'a>(
        cx: &mut JsScope<'a>,
        this: JsLocal<'a>,
        method: &'static str,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        match this.as_wrapper() {
            Some(decoder) => Ok(decoder),
            None => Self::left_by_call(cx, this, method),
        }
    }

    #[inline(never)]
    fn left_by_call<'a>(
        cx: &mut JsScope<'a>,
        this: JsLocal<'a>,
        method: &'static str,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        if let Some(this) = this.downcast::<JSObject>()
            && let Some(decoder) = this.get_if_exists(cx, BuiltinName::decode)?
            && let Some(decoder) = decoder.as_wrapper()
        {
            return Ok(decoder);
        }
        Err(cx.heap.error_with_code(
            ErrorCode::INVALID_THIS,
            format_args!("Can only call StringDecoder.{method} on instances of StringDecoder"),
        ))
    }

    #[inline(always)]
    fn decode_view<'a>(
        &self,
        heap: &JsHeap<'a>,
        view: View<'a>,
        offset: usize,
        incomplete: Incomplete,
    ) -> Result<'a, Text<'a>> {
        if view.is_shared() {
            return self.decode_shared_view(heap, view, offset, incomplete);
        }
        view.upcast::<BufferSource>().with_bytes(heap, |bytes| {
            let chunk = bytes.get(offset..wrap_length(bytes.len()));
            self.decode(heap, chunk.unwrap_or_default(), incomplete)
        })
    }

    /// Of a copy: another thread can write the bytes between the pass that measures them and the one that converts them.
    #[inline(never)]
    fn decode_shared_view<'a>(
        &self,
        heap: &JsHeap<'a>,
        view: View<'a>,
        offset: usize,
        incomplete: Incomplete,
    ) -> Result<'a, Text<'a>> {
        let copy = view
            .upcast::<BufferSource>()
            .with_racy_bytes(heap, |bytes| {
                let (bytes, _) = bytes.split_at(wrap_length(bytes.len()))?;
                Some(bytes.split_at(offset)?.1.try_to_vec())
            });
        self.decode(heap, &copy.transpose()?.unwrap_or_default(), incomplete)
    }

    fn decode<'a>(
        &self,
        heap: &JsHeap<'a>,
        chunk: &[u8],
        incomplete: Incomplete,
    ) -> Result<'a, Text<'a>> {
        if chunk.len() > MAX_FLAT_CHUNK.min(bun_core::String::max_length() / 2) {
            return self.decode_to_rope(heap, chunk, incomplete);
        }
        let mut splitter = self.splitter.get();
        let (head, body) = splitter.split(chunk, incomplete);
        self.splitter.set(splitter);
        transcode::to_js(heap, splitter.encoding(), &head, body)
            .map_err(|_| heap.memory_allocation_failed())
    }

    #[cold]
    fn decode_to_rope<'a>(
        &self,
        heap: &JsHeap<'a>,
        chunk: &[u8],
        incomplete: Incomplete,
    ) -> Result<'a, Text<'a>> {
        let mut splitter = self.splitter.get();
        let (head, body) = splitter.split(chunk, Incomplete::Hold);
        let (tail, _) = splitter.split(&[], incomplete);
        self.splitter.set(splitter);
        let encoding = match splitter.encoding() {
            Encoding::Utf8 => BufferEncoding::Utf8,
            Encoding::Utf16le => BufferEncoding::Utf16le,
            Encoding::Latin1 => BufferEncoding::Latin1,
            Encoding::Ascii => BufferEncoding::Ascii,
            Encoding::Base64 => BufferEncoding::Base64,
            Encoding::Base64url => BufferEncoding::Base64url,
            Encoding::Hex => BufferEncoding::Hex,
        };
        let text =
            |bytes| heap.create_string(crate::webcore::encoding::to_bun_string(bytes, encoding));
        Ok(heap.concat_strings([text(&head)?, text(body)?, text(&tail)?])?)
    }
}

#[inline(always)]
fn parse_encoding<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    let name = value.as_string().and_then(JsLocal::flat_latin1);
    match name.and_then(|name| Encoding::named(name.characters())) {
        Some(encoding) => Ok(encoding),
        None => parse_encoding_slow(cx, value),
    }
}

#[inline(never)]
fn parse_encoding_slow<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if let Some(name) = value.as_string()
        && let name = name.view(&cx.heap)?
        && name.length() <= "base64url".len()
        && let Some(encoding) = Encoding::named(&name.to_utf8())
    {
        return Ok(encoding);
    }
    let name = value.to_string(cx)?.view(&cx.heap)?;
    Err(cx.heap.error_with_code_of_parts(
        ErrorCode::UNKNOWN_ENCODING,
        [
            EncodedSlice::latin1(b"Unknown encoding: "),
            name.to_encoded_slice(),
        ],
    ))
}

#[inline(always)]
fn attached_view(value: JsLocal<'_>) -> Option<View<'_>> {
    value
        .downcast::<JSArrayBufferView>()
        .filter(|view| !view.is_detached())
}

#[inline(always)]
fn require_view<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, View<'a>> {
    attached_view(value).ok_or_else(|| heap.type_error(format_args!("Expected Uint8Array")))
}

/// A view of 4 GiB decodes as an empty one. Node throws `ERR_STRING_TOO_LONG`.
fn wrap_length(length: usize) -> usize {
    length as u32 as usize
}
