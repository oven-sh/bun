use core::cell::Cell;

use bun_ptr::{CellExt as _, RefPtr};
use bun_sys::Error as SysError;

use crate::webcore::blob::SizeType as BlobSizeType;
use crate::webcore::fetch::fetch_tasklet::FetchTasklet;
use crate::webcore::jsc::{JSGlobalObject, JSPromise, JSValue};
use crate::webcore::sink::AnyControlledSink;
use crate::webcore::streams::{
    EncodedChunk, SourceHandle, Start, StreamError, StreamResult, Writable, WritablePending,
};

bun_core::declare_scope!(FetchRequestBodySinkLog, visible);

/// JSSink streaming a fetch() request body into the HTTP thread's ThreadSafeStreamBuffer
/// with chunked framing; one write per drain-ack.
pub(crate) struct FetchRequestBodySink {
    /// Held until the request body ends.
    pub task: Cell<Option<RefPtr<FetchTasklet>>>,
    pub source: Cell<SourceHandle>,
    high_water_mark: Cell<BlobSizeType>,
    /// Shared pending drain promise for `write()` and `flush(true)`; resolved
    /// in `on_drain()`.
    pub pending: WritablePending,
    /// Bytes written since last on_drain; >0 guarantees a drain ack is owed.
    pending_bytes: Cell<BlobSizeType>,
    pub ended: Cell<bool>,
    pub done: Cell<bool>,
}

impl FetchRequestBodySink {
    pub(crate) const NAME: &'static str = "FetchRequestBodySink";

    pub(crate) fn new(task: RefPtr<FetchTasklet>) -> Self {
        Self {
            task: Cell::new(Some(task)),
            source: Cell::default(),
            high_water_mark: Cell::new(16384),
            pending: WritablePending::default(),
            pending_bytes: Cell::new(0),
            ended: Cell::new(false),
            done: Cell::new(false),
        }
    }

    pub(crate) fn start(
        &self,
        stream_start: &Start,
        _: &bun_jsc::ScriptExecutionContext,
    ) -> bun_sys::Result<()> {
        if self.ended.get() {
            return bun_sys::Result::Ok(());
        }
        if let &Start::ChunkSize(chunk_size) = stream_start {
            if chunk_size > 0 {
                self.high_water_mark.set(chunk_size);
            }
        }
        self.source.get().start();
        bun_sys::Result::Ok(())
    }

    fn write_chunk(&self, chunk: EncodedChunk<'_>) -> Writable<'_> {
        if self.ended.get() {
            return Writable::Done;
        }
        // `write_request_data` runs no script, so nothing reads `task` while it is taken.
        let result = self.task.with_taken(|task| match task {
            Some(task) => task.write_request_data(chunk, self.high_water_mark.get() as usize),
            None => Writable::Done,
        });
        let (len, backed_up) = match result {
            Writable::Owned(len) if len > 0 => (len, false),
            Writable::Backpressure(len) => (len, true),
            other => return other,
        };
        self.pending_bytes
            .set(self.pending_bytes.get().saturating_add(len));
        if matches!(
            self.source.get(),
            SourceHandle::ByteStream(_) | SourceHandle::FileReader(_)
        ) {
            // Native sources are push-driven by a macrotask (on_body_received);
            // only park them when the cross-thread buffer is actually over HWM.
            return if backed_up {
                Writable::Backpressure(len)
            } else {
                Writable::Owned(len)
            };
        }
        // JS pump: every scheduled write owes an `on_drain` ConcurrentTask. Park
        // on each so the event loop reaches the I/O poll before resuming; batching
        // sync writes here lets the HTTP thread re-enqueue the drain ack before
        // the microtask loop yields and starves uWS callbacks and timers.
        self.pending.set_result(Ok(len));
        Writable::Pending(&self.pending)
    }

    pub(crate) fn write(&self, data: &StreamResult<'_>) -> Writable<'_> {
        bun_core::scoped_log!(FetchRequestBodySinkLog, "write({})", data.slice().len());
        self.write_chunk(EncodedChunk::Bytes(data.slice()))
    }

    pub(crate) fn write_latin1(&self, data: &StreamResult<'_>) -> Writable<'_> {
        let bytes = data.slice();
        if bun_core::strings::is_all_ascii(bytes) {
            return self.write_chunk(EncodedChunk::Bytes(bytes));
        }
        self.write_chunk(EncodedChunk::Latin1(bytes))
    }

    pub(crate) fn write_utf16(&self, text: &[u16]) -> Writable<'_> {
        self.write_chunk(EncodedChunk::Utf16(text))
    }

    pub(crate) fn flush_from_js(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        wait: bool,
    ) -> bun_sys::Result<JSValue> {
        if self.pending.is_pending() {
            return bun_sys::Result::Ok(self.pending.promise(cx));
        }
        if self.done.get() || self.ended.get() {
            return bun_sys::Result::Ok(JSPromise::resolved_promise_value(
                cx.global(),
                JSValue::js_number(0.0),
            ));
        }
        if wait && self.pending_bytes.get() > 0 {
            // Bytes were scheduled to the HTTP thread since the last drain ack,
            // so an `on_drain` is guaranteed to arrive and resolve this.
            self.pending.set_result(Ok(self.pending_bytes.get()));
            return bun_sys::Result::Ok(self.pending.promise(cx));
        }
        bun_sys::Result::Ok(JSPromise::resolved_promise_value(
            cx.global(),
            JSValue::js_number(0.0),
        ))
    }

    pub(crate) fn end(&self, err: Option<SysError>) -> bun_sys::Result<()> {
        let task = self.end_from_stream(err.map(StreamError::Error));
        debug_assert!(task.is_none());
        bun_sys::Result::Ok(())
    }

    /// Native-path terminator called from `SinkHandle::end`. Carries the full
    /// `StreamError` so a JS-valued upstream error (e.g. fetch reset) reaches
    /// `write_end_request(Some(js))` instead of being silently dropped to EOF.
    /// Returns the ref on the tasklet, which owns `self`. It can be the last ref.
    #[must_use]
    pub(crate) fn end_from_stream(&self, err: Option<StreamError>) -> Option<RefPtr<FetchTasklet>> {
        if self.ended.get() {
            return None;
        }
        self.ended.set(true);
        if matches!(
            self.source.get(),
            SourceHandle::ByteStream(_) | SourceHandle::FileReader(_)
        ) {
            // Native source drove this call and already cleared its own `sink`
            // field; detach (not cancel) so we don't re-enter the source while
            // it is still on the stack (FileReader.on_reader_error ref-leak).
            self.source.set(SourceHandle::None);
            let task = self.task.take()?;
            task.write_end_request(err.map(|e| e.to_js(&task.global_this)));
            return Some(task);
        }
        // JS pump path: the assign_to_stream result handler releases `task`.
        let sys_err = match err {
            Some(StreamError::Error(e)) => Some(e),
            _ => None,
        };
        self.source.get().close(sys_err);
        None
    }

    pub(crate) fn end_from_js(&self, _cx: &bun_jsc::JsThread<'_>) -> bun_sys::Result<JSValue> {
        let _ = self.end(None);
        bun_sys::Result::Ok(JSValue::js_number(0.0))
    }

    /// HTTP-thread drain ack: resolves the pending write/flush promise and wakes source.ready().
    pub(crate) fn on_drain(&self, _global_this: &JSGlobalObject) {
        bun_core::scoped_log!(FetchRequestBodySinkLog, "onDrain");
        self.pending_bytes.set(0);
        self.pending.run();
        self.source.get().ready(None, None);
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let size = |task: &mut Option<RefPtr<FetchTasklet>>| {
            let buffer = task.as_ref()?.request_body_streaming_buffer.borrow();
            Some(buffer.as_ref()?.lock().size())
        };
        self.task.with_taken(size).unwrap_or(0)
    }
}

impl crate::webcore::sink::JsSinkType for FetchRequestBodySink {
    const NAME: &'static str = Self::NAME;

    crate::impl_js_sink_forwarders!(start_takes_context);

    type Entered<'a> = &'a Self;
    unsafe fn enter<'a>(this: core::ptr::NonNull<Self>) -> &'a Self {
        // SAFETY: trait contract.
        unsafe { this.as_ref() }
    }

    fn end_from_js(
        this: &mut Self::Entered<'_>,
        cx: &bun_jsc::JsThread<'_>,
    ) -> bun_sys::Result<JSValue> {
        Self::end_from_js(this, cx)
    }
}

impl crate::webcore::sink::ControlledSink for FetchRequestBodySink {
    fn to_any_sink(this: core::ptr::NonNull<Self>) -> AnyControlledSink {
        AnyControlledSink::FetchRequestBodySink(this)
    }

    unsafe fn controller_finalize(this: *mut Self) {
        // SAFETY: trait contract. The tasklet owns `*this`, and `task` can be its last ref.
        drop(unsafe { (*this).task.take() });
    }

    fn source<'a>(this: &'a mut Self::Entered<'_>) -> &'a Cell<SourceHandle> {
        &this.source
    }
}
