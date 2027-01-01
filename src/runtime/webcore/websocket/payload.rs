//! `(BufferSource or Blob or USVString)`

use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{JSArrayBuffer, JSArrayBufferView, JSStringView, WrapperGuard};

use super::client::Copy;
use crate::webcore::{Blob, BlobExt as _};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Accept {
    /// As WebIDL: neither shared nor resizable.
    FixedBuffers,
    AnyBuffer,
}

pub(super) enum Payload<'a> {
    /// An unpaired surrogate is replaced when it is encoded.
    Text(JSStringView<'a>),
    Buffer(JsLocal<'a, BufferSource>),
    Blob(WrapperGuard<'a, Blob>),
    Copied(Vec<u8>),
}

impl<'a> Payload<'a> {
    pub(super) fn from_js(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        function: &str,
        accept: Accept,
    ) -> Result<'a, Self> {
        if let Some(text) = value.as_string() {
            return Ok(Self::Text(text.view(&cx.heap)?));
        }
        let (buffer, is_shared, is_resizable, expected) =
            if let Some(view) = value.downcast::<JSArrayBufferView>() {
                let (is_shared, is_resizable) = (view.is_shared(), view.is_resizable());
                (view.upcast(), is_shared, is_resizable, "ArrayBufferView")
            } else if let Some(buffer) = value.downcast::<JSArrayBuffer>() {
                let is_resizable = buffer.max_byte_length().is_some();
                (
                    buffer.upcast(),
                    buffer.is_shared(),
                    is_resizable,
                    "ArrayBuffer",
                )
            } else {
                return Self::from_blob_or_other(cx, value, function);
            };
        if accept == Accept::FixedBuffers && (is_shared || is_resizable) {
            return Err(cx.heap.invalid_arguments(format_args!(
                "Argument 1 ('data') to WebSocket.{function} must be an instance of {expected}"
            )));
        }
        if !is_shared && !bun_core::js_threads::enabled() {
            return Ok(Self::Buffer(buffer));
        }
        let length = buffer.with_racy_bytes(&cx.heap, |it| it.len());
        let mut copy = Vec::new();
        (copy.try_reserve_exact(length)).map_err(|_| bun_alloc::AllocError)?;
        buffer.append_bytes_to(&mut copy, length);
        Ok(Self::Copied(copy))
    }

    fn from_blob_or_other(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        function: &str,
    ) -> Result<'a, Self> {
        match value.as_class_ref::<Blob>() {
            Some(blob) if blob.in_memory_view().is_some() => Ok(Self::Blob(blob)),
            Some(_) => Err(cx.heap.error(format_args!(
                "{function} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first"
            ))),
            None => Ok(Self::Text(value.to_usv_string(cx)?.view(&cx.heap)?)),
        }
    }

    pub(super) fn read<R>(&self, heap: &JsHeap<'a>, f: impl FnOnce(Copy<'_>) -> R) -> R {
        match self {
            Self::Text(text) => f(Copy::from(&**text)),
            Self::Buffer(buffer) => buffer.with_bytes(heap, |it| f(Copy::Bytes(it))),
            Self::Blob(blob) => f(Copy::Bytes(blob.shared_view())),
            Self::Copied(bytes) => f(Copy::Bytes(bytes)),
        }
    }

    pub(super) fn byte_length(&self, heap: &JsHeap<'a>) -> usize {
        self.read(heap, |it| it.content_len())
    }
}
