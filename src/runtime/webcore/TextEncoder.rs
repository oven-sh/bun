//! <https://encoding.spec.whatwg.org/#interface-textencoder>
#![forbid(unsafe_code)]

use bun_core::strings::{self, CodeUnits};
use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{JSArrayBufferView, JSString, JsResult};
use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

use crate::generated_bindgen::text_encoder::{
    TextEncoderEncodeIntoResult, TextEncoderEncoding, TextEncoderInspectResult,
};

type Bytes<'a> = JsLocal<'a, BufferSource>;

const SHORT_LENGTH: usize = 64;

fn copy<'a>(heap: &JsHeap<'a>, bytes: &[u8]) -> JsResult<Bytes<'a>> {
    heap.create_uint8_array_with(bytes.len(), |mut to| to.append(bytes))
}

fn encode_latin1<'a>(heap: &JsHeap<'a>, latin1: &[u8]) -> JsResult<Bytes<'a>> {
    if latin1.len() < SHORT_LENGTH {
        if strings::is_all_ascii(latin1) {
            return copy(heap, latin1);
        }
        let mut utf8 = [0; SHORT_LENGTH * 2];
        let length = strings::copy_latin1_into_utf8(&mut utf8, latin1).written;
        return copy(heap, &utf8[..length]);
    }
    if strings::first_non_ascii(latin1).is_none() {
        return copy(heap, latin1);
    }
    let input = WithUtf8Len::latin1(latin1);
    heap.create_uint8_array_with(input.utf8_len(), |to| {
        simdutf::convert::latin1::to::utf8(input, to);
    })
}

fn encode_utf16<'a>(heap: &JsHeap<'a>, utf16: &[u16]) -> JsResult<Bytes<'a>> {
    if utf16.len() <= SHORT_LENGTH {
        let mut utf8 = [0; SHORT_LENGTH * 3];
        let length = strings::copy_utf16_into_utf8(&mut utf8, utf16).written;
        return copy(heap, &utf8[..length]);
    }
    let input = WithUtf8Len::utf16_with_replacement(utf16);
    heap.create_uint8_array_with(input.utf8_len(), |to| {
        strings::write_utf16_as_utf8(to, input);
    })
}

/// A rope stays one.
#[inline]
fn to_string<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<JsLocal<'a, JSString>> {
    value.as_string().map_or_else(|| value.to_string(cx), Ok)
}

pub(crate) struct TextEncoder;

impl TextEncoder {
    pub(crate) fn constructor() -> Self {
        Self
    }

    pub(crate) fn get_encoding<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a, JSString> {
        TextEncoderEncoding::Utf8.to_js_string(heap).upcast()
    }

    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
        depth: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if depth.to_js().is_number() && depth.to_js().as_number() < 0.0 {
            return Ok(this);
        }
        if this.as_wrapper::<Self>().is_none() {
            return Err(heap.type_error(format_args!(
                "Cannot read private member #encoding from an object whose class did not declare it"
            )));
        }
        let encoding = TextEncoderEncoding::Utf8;
        TextEncoderInspectResult { encoding }.into_js(heap)
    }

    pub(crate) fn encode<'a>(
        &self,
        cx: &mut JsScope<'a>,
        input: JsLocal<'a>,
    ) -> Result<'a, Bytes<'a>> {
        cx.heap.check_termination()?;
        if input.is_undefined() {
            return Ok(copy(&cx.heap, &[])?);
        }
        let input = to_string(cx, input)?;
        let heap = &cx.heap;
        if let Some(bytes) = input.ascii_rope_to_uint8_array(heap)? {
            return Ok(bytes);
        }
        Ok(match input.view(heap)?.to_encoded_slice().code_units() {
            CodeUnits::U8(latin1) => encode_latin1(heap, latin1)?,
            CodeUnits::U16(utf16) => encode_utf16(heap, utf16)?,
        })
    }

    pub(crate) fn encode_into<'a>(
        &self,
        cx: &mut JsScope<'a>,
        source: JsLocal<'a>,
        destination: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        cx.heap.check_termination()?;
        let source = to_string(cx, source)?.view(&cx.heap)?;
        let Some(destination) = destination.downcast::<JSArrayBufferView>() else {
            return Err(cx.heap.type_error(format_args!("Expected Uint8Array")));
        };
        let strings::EncodeIntoResult { read, written } = destination.write_utf8(cx, &source);
        TextEncoderEncodeIntoResult { read, written }.into_js(&cx.heap)
    }
}
