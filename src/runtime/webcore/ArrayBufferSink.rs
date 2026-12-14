use core::cell::Cell;

use crate::webcore::streams::{self, Writable};
use bun_collections::ByteVecExt;
use bun_jsc::HostReturn as _;
use bun_jsc::{ArrayBuffer, JSType, JSValue};
use bun_ptr::{CellExt as _, VecCellExt as _};
use bun_sys as syscall;

#[derive(Default)]
pub(crate) struct ArrayBufferSink {
    bytes: Cell<Vec<u8>>,
    done: Cell<bool>,
    streaming: Cell<bool>,
    as_uint8array: Cell<bool>,
}

impl ArrayBufferSink {
    pub(crate) fn start(&self, stream_start: &streams::Start) -> bun_sys::Result<()> {
        self.bytes.clear();

        if let streams::Start::ArrayBufferSink {
            chunk_size,
            as_uint8array,
            stream,
        } = *stream_start
        {
            if chunk_size > 0 {
                self.bytes
                    .with_taken(|bytes| bytes.try_reserve_exact(chunk_size as usize))
                    .map_err(|_| syscall::Error::oom())?;
            }

            self.as_uint8array.set(as_uint8array);
            self.streaming.set(stream);
        }

        self.done.set(false);
        Ok(())
    }

    pub(crate) fn flush_from_js(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        _wait: bool,
    ) -> bun_sys::Result<JSValue> {
        if self.streaming.get() {
            let value = self.bytes.read(|bytes| {
                if self.as_uint8array.get() {
                    ArrayBuffer::create::<{ JSType::Uint8Array }>(cx.global(), bytes)
                } else {
                    ArrayBuffer::create::<{ JSType::ArrayBuffer }>(cx.global(), bytes)
                }
            });
            self.bytes.clear();
            // Host return: empty ⇒ the exception `create` left pending.
            return Ok(value.or_pending_exception());
        }

        Ok(JSValue::js_number(0.0))
    }

    pub(crate) fn write(&self, data: &streams::Result<'_>) -> Writable<'static> {
        let len = self.bytes.with_taken(|bytes| bytes.write(data.slice()));
        Writable::Owned(u64::from(bun_core::handle_oom(len)))
    }

    pub(crate) fn write_latin1(&self, data: &streams::Result<'_>) -> Writable<'static> {
        let len = self
            .bytes
            .with_taken(|bytes| bytes.write_latin1(data.slice()));
        Writable::Owned(u64::from(bun_core::handle_oom(len)))
    }

    pub(crate) fn write_utf16(&self, text: &[u16]) -> Writable<'static> {
        let len = self.bytes.with_taken(|bytes| bytes.write_utf16(text));
        Writable::Owned(u64::from(bun_core::handle_oom(len)))
    }

    pub(crate) fn end(&self, _: Option<syscall::Error>) -> bun_sys::Result<()> {
        Ok(())
    }

    pub(crate) fn memory_cost(&self) -> usize {
        // Since this is a JSSink, the NewJSSink function does @sizeOf(JSSink)
        // which includes @sizeOf(ArrayBufferSink).
        self.bytes.capacity()
    }
}

impl crate::webcore::sink::WrappedSink for ArrayBufferSink {
    type Wrapped = Box<Self>;
}

impl crate::webcore::sink::JsSinkType for ArrayBufferSink {
    const NAME: &'static str = "ArrayBufferSink";

    crate::impl_js_sink_forwarders!();

    fn end_from_js(&self, cx: &bun_jsc::JsThread<'_>) -> bun_sys::Result<JSValue> {
        let value = if self.done.replace(true) {
            ArrayBuffer::create::<{ JSType::ArrayBuffer }>(cx.global(), b"")
        } else {
            let mut bytes = self.bytes.take();
            bytes.shrink_to_fit();
            let kind = if self.as_uint8array.get() {
                JSType::Uint8Array
            } else {
                JSType::ArrayBuffer
            };
            ArrayBuffer::from_default_allocator(cx.global(), kind, bytes)
        };
        Ok(value.or_pending_exception())
    }
}
