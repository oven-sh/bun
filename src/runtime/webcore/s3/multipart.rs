//! The JS side of an upload: feeds [`Upload`], sends its requests and settles the promises.

use core::cell::Cell;
use core::ptr::NonNull;

use bun_core::scoped_log;
use bun_io::JsKeepAlive;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    JSGlobalObject, JSPromise, JSPromiseStrong, JSPromiseStrongCell, JSValue, JsCell, JsResult,
};
use bun_ptr::RefPtr;
use bun_s3_signing::error::S3Error;
use bun_s3_signing::upload::{Request, Step, Upload};
use bun_s3_signing::{ACL, MultiPartUploadOptions, S3Credentials, StorageClass};
use bun_sys as sys;

use crate::webcore::BlobSizeType;
use crate::webcore::readable_stream::Strong as ReadableStreamStrong;
use crate::webcore::s3::client::s3_error_to_js;
use crate::webcore::s3::simple_request::{
    Callback, Options, S3UploadResult, execute_simple_s3_request,
};
use crate::webcore::sink::{AnyControlledSink, ControlledSink, JsSinkType, WrappedSink};
use crate::webcore::streams::{
    EncodedChunk, SourceHandle, Start, StreamError, StreamResult, Writable, WritablePending,
};

bun_core::declare_scope!(S3Upload, hidden);

// (Aligned for `NativePromiseContext`, which packs its tag into the pointer's low bits.)
#[derive(bun_ptr::CellRefCounted)]
#[repr(align(16))]
pub(crate) struct NetworkSink {
    ref_count: Cell<u32>,
    /// Until the upload finishes. `source` is attached only that long.
    self_ref: JsCell<Option<RefPtr<NetworkSink>>>,
    upload: JsCell<Upload>,
    target: Target,
    poll_ref: JsKeepAlive,
    /// Fails the upload when the context of its script stops.
    abort_handle: bun_jsc::AbortHandleOf<Self>,
    context: bun_jsc::ContextId,
    pub(crate) source: Cell<SourceHandle>,
    /// What `write()` returns to a JS controller under backpressure.
    pending: WritablePending,
    flush_promise: JSPromiseStrongCell,
    end_promise: JSPromiseStrongCell,
    owed: JsCell<Owed>,
}

pub(crate) struct Target {
    pub(crate) credentials: RefPtr<S3Credentials>,
    pub(crate) path: Box<[u8]>,
    /// As `Options::proxy_url`.
    pub(crate) proxy: Option<Box<[u8]>>,
    pub(crate) content_type: Option<Box<[u8]>>,
    pub(crate) content_disposition: Option<Box<[u8]>>,
    pub(crate) content_encoding: Option<Box<[u8]>>,
    pub(crate) acl: Option<ACL>,
    pub(crate) storage_class: Option<StorageClass>,
    pub(crate) request_payer: bool,
}

/// What is left to report besides the pending `flush()` and `end()`.
#[derive(Default)]
pub(crate) enum Owed {
    #[default]
    Nothing,
    /// The result of `upload_stream`.
    Result {
        promise: JSPromiseStrong,
        callback: Option<Box<dyn FnOnce(S3UploadResult<'_>)>>,
        /// Roots the pump, which only the stream reaches.
        stream: ReadableStreamStrong,
        /// Why the stream failed. It wins over the upload's own error.
        stream_error: bun_jsc::strong::Optional,
    },
    /// A `writer()` failed with nobody to tell: it takes writes until `end()`.
    /// The error waits for the next `flush()` or `end()`.
    Unreported(Option<UnreportedError>),
}

pub(crate) struct UnreportedError {
    code: Box<[u8]>,
    message: Box<[u8]>,
}

bun_jsc::impl_abort_handle_owner!(NetworkSink, abort_handle, |this, _cause| {
    // SAFETY: trait contract.
    unsafe { RefPtr::init_ref(this) }.abort();
});

/// Fails the upload of a `writer()` that was collected before `end()`, outside the GC sweep.
pub(crate) struct WriterCollected;
impl bun_event_loop::Taskable for WriterCollected {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::S3UploadWriterCollected;
    type Payload = RefPtr<NetworkSink>;
    /// The context that stopped fails the upload through `abort_handle`.
    fn release_unrun(_: Self::Payload) {}
    fn context(sink: &Self::Payload) -> bun_event_loop::ContextId {
        sink.context
    }
}
impl WriterCollected {
    pub(crate) fn run(sink: &RefPtr<NetworkSink>) -> JsResult<()> {
        let message = b"S3 writer was garbage collected before end() was called";
        sink.fail(b"UnknownError", message)
    }
}

impl NetworkSink {
    pub(crate) fn new(
        cx: &bun_jsc::JsThread<'_>,
        target: Target,
        options: MultiPartUploadOptions,
        owed: Owed,
    ) -> RefPtr<Self> {
        let this = RefPtr::new(Self {
            ref_count: Cell::new(1),
            self_ref: JsCell::new(None),
            upload: JsCell::new(Upload::new(options)),
            target,
            poll_ref: JsKeepAlive::active(),
            abort_handle: bun_jsc::AbortHandle::for_owner::<Self>(),
            context: cx.context().id(),
            source: Cell::default(),
            pending: WritablePending::default(),
            flush_promise: JSPromiseStrongCell::default(),
            end_promise: JSPromiseStrongCell::default(),
            owed: JsCell::new(owed),
        });
        this.self_ref.set(Some(this.clone()));
        // SAFETY: heap-allocated, and it leaves its context when it finishes.
        unsafe { bun_jsc::AbortHandle::arm_owner(this.as_ptr(), cx.context()) };
        this
    }

    /// For a call that can finish the upload. `None` once it has finished.
    pub(crate) fn self_ref(&self) -> Option<RefPtr<Self>> {
        self.self_ref.get().clone()
    }

    pub(crate) fn is_ended(&self) -> bool {
        self.upload.get().is_ended()
    }

    fn context(&self) -> &bun_jsc::ScriptExecutionContext {
        VirtualMachine::get().context_of(self.context)
    }

    /// Runs no JS, and the reply never comes inside this call.
    fn send(self: &RefPtr<Self>, request: Request) {
        let target = &self.target;
        let query = request.query();
        let mut options = Options {
            path: &target.path,
            method: request.method(),
            search_params: query.as_deref().map(str::as_bytes),
            proxy_url: target.proxy.as_deref(),
            request_payer: target.request_payer,
            ..Default::default()
        };
        if let Request::Put(_) | Request::Create = request {
            options.content_type = target.content_type.as_deref();
            options.content_disposition = target.content_disposition.as_deref();
            options.content_encoding = target.content_encoding.as_deref();
            options.acl = target.acl;
            options.storage_class = target.storage_class;
        }
        let context = match request {
            // The store bills the parts, so this goes out for a context that stopped too.
            Request::Abort(_) => VirtualMachine::get().root_context(),
            _ => self.context(),
        };
        let callback = Callback::Sink(self.clone(), request);
        let sent = execute_simple_s3_request(&target.credentials, context, options, callback);
        debug_assert!(sent.is_ok());
    }

    fn send_ready(&self) {
        // Made in a context that had stopped: the abort comes a turn later.
        if self.abort_handle.context_stopped() {
            return;
        }
        while let Some(this) = self.self_ref.get()
            && let Some(request) = self.upload.with_mut(Upload::next_request)
        {
            this.send(request);
        }
    }

    pub(crate) fn on_reply(
        self: &RefPtr<Self>,
        request: Request,
        reply: Result<&[u8], S3Error<'_>>,
    ) -> JsResult<()> {
        scoped_log!(S3Upload, "{:?} ok={}", request.method(), reply.is_ok());
        let step = self.upload.with_mut(|upload| match reply {
            Ok(text) => upload.on_success(request, text),
            // In a context that stopped it would only be aborted again.
            Err(error) => upload.on_failure(request, error, !self.context().is_stopped()),
        });
        self.take_step(step)
    }

    fn fail(self: &RefPtr<Self>, code: &[u8], message: &[u8]) -> JsResult<()> {
        let error = S3Error { code, message };
        self.take_step(self.upload.with_mut(|upload| upload.fail(error)))
    }

    fn abort(self: &RefPtr<Self>) {
        let _ = self.fail(b"AbortError", b"The operation was aborted");
    }

    /// `self` is the caller's own ref, never the one in `self_ref`.
    fn take_step(self: &RefPtr<Self>, step: Step<'_>) -> JsResult<()> {
        let (result, abort) = match step {
            Step::Nothing => return Ok(()),
            Step::Send(request) => {
                self.send(request);
                return Ok(());
            }
            Step::Drained(flushed) => {
                self.send_ready();
                if flushed > 0 && !self.upload.get().has_backpressure() {
                    self.on_writable(flushed);
                }
                return Ok(());
            }
            Step::Succeeded => (S3UploadResult::Success, None),
            Step::Failed(error, abort) => (S3UploadResult::Failure(error), abort),
        };
        self.abort_handle.leave();
        self.self_ref.set(None);
        let settled = self.report(result);
        // Whoever still holds a ref may hold it for as long as the collector likes.
        self.poll_ref.unref(bun_io::js_vm_ctx());
        if let Some(abort) = abort {
            self.send(abort);
        }
        settled
    }

    fn on_writable(&self, flushed: usize) {
        // A stream that ended has nothing left to write: its `flush()` waits for the result.
        if self.is_ended() && matches!(self.owed.get(), Owed::Result { .. }) {
            return;
        }
        if let Some(promise) = self.flush_promise.take().value_or_empty().as_promise() {
            let flushed = JSValue::js_number(flushed as f64);
            crate::dispatch::fold(promise.resolve(promise.global(), flushed));
        }
        self.pending.run();
        self.source.get().ready(None, None);
    }

    /// After an `Err` nothing else is settled, and everything is still released.
    fn report(&self, result: S3UploadResult<'_>) -> JsResult<()> {
        let (flush, end) = (self.flush_promise.take(), self.end_promise.take());
        let owed = self.owed.take();
        let mut _drain = None;
        if let Owed::Nothing = owed {
            let is_pending = flush.has_value() || end.has_value();
            if !is_pending || VirtualMachine::get().reports_to_nobody() {
                if let S3UploadResult::Failure(error) = result {
                    self.owed.set(Owed::Unreported(Some(UnreportedError {
                        code: error.code.into(),
                        message: error.message.into(),
                    })));
                }
                return Ok(());
            }
            _drain = Some(VirtualMachine::get().enter_event_loop_scope());
        }
        let result_promise = match &owed {
            Owed::Result { promise, .. } => Some(promise),
            _ => None,
        };
        let error = match (&result, &owed) {
            (S3UploadResult::Success, _) => None,
            (_, Owed::Result { stream_error, .. }) if stream_error.has() => {
                Some(stream_error.swap())
            }
            // One error object rejects all the promises. A resumed pump creates `end` and `flush` in the main realm.
            (S3UploadResult::Failure(error), _) => result_promise
                .into_iter()
                .chain([&end, &flush])
                .find_map(|promise| {
                    let promise = promise.value_or_empty();
                    let global = promise.as_promise()?.global();
                    Some(s3_error_to_js(error, global, Some(&self.target.path)))
                }),
        };
        let settle = |promise: JSPromiseStrong, bytes: u64| match (
            promise.value_or_empty().as_promise(),
            error,
        ) {
            (None, _) => Ok(()),
            (Some(promise), Some(error)) => promise.reject(promise.global(), Ok(error)),
            (Some(promise), None) => {
                promise.resolve(promise.global(), JSValue::js_number(bytes as f64))
            }
        };
        let accepted = self.upload.get().accepted();
        self.pending.end();
        let mut settled = settle(flush, 0).and_then(|()| settle(end, accepted));
        self.source.get().close(None);
        self.source.take().detach();
        if let Owed::Result {
            promise,
            callback,
            stream,
            ..
        } = owed
        {
            drop(stream);
            settled = settled.and_then(|()| settle(promise, accepted));
            if let Some(callback) = callback {
                callback(result);
            }
        }
        settled
    }

    fn has_unreported_error(&self) -> bool {
        matches!(self.owed.get(), Owed::Unreported(Some(_)))
    }

    /// A promise that rejects with the error nobody has seen yet. Only the first call gets it.
    fn take_unreported(&self, global: &JSGlobalObject) -> Option<JSValue> {
        // The script of a disposed graph hears nothing, so the error stays for whoever else holds the writer.
        if self.has_unreported_error() && global.bun_vm().reports_to_nobody() {
            return Some(JSPromise::create(global).to_js());
        }
        let UnreportedError { code, message } = self.owed.with_mut(|owed| match owed {
            Owed::Unreported(error) => error.take(),
            _ => None,
        })?;
        let error = S3Error {
            code: &code,
            message: &message,
        };
        let error = s3_error_to_js(&error, global, Some(&self.target.path));
        Some(JSPromise::rejected_promise(global, error).to_js())
    }

    /// From here only the promise of `upload_stream` settles.
    pub(crate) fn on_pump_done(&self) {
        drop((self.flush_promise.take(), self.end_promise.take()));
        self.pending.discard();
        self.source.take().detach();
    }

    pub(crate) fn on_pump_rejected(self: &RefPtr<Self>, reason: JSValue) {
        bun_removable_features::removable_body_behind_value!(S3Client, {
            self.on_pump_done();
            // Also when the commit is out and goes on.
            self.owed.with_mut(|owed| {
                if let Owed::Result { promise, .. } = owed
                    && !reason.is_empty_or_undefined_or_null()
                    && let Some(promise) = core::mem::take(promise).value_or_empty().as_promise()
                {
                    let _ = promise.reject(promise.global(), Ok(reason));
                }
            });
            self.fail_from_source(JSValue::ZERO);
        })
    }

    /// Script was terminated inside `upload_stream`: nobody gets its promise, and no error can be made.
    pub(crate) fn on_pump_terminated(self: &RefPtr<Self>) {
        self.pending.end();
        self.on_pump_done();
        if !self.is_ended() {
            drop(self.owed.take());
            self.abort();
        }
    }

    /// The stream failed, so what it wrote is not the whole object.
    fn fail_from_source(self: &RefPtr<Self>, reason: JSValue) {
        self.owed.with_mut(|owed| {
            if let Owed::Result { stream_error, .. } = owed
                && !reason.is_empty_or_undefined_or_null()
            {
                stream_error.set(VirtualMachine::get(), reason);
            }
        });
        let _ = self.fail(b"UnknownError", b"ReadableStream ended with an error");
    }

    /// From the `ByteStream`, which has let go of the sink.
    pub(crate) fn end_from_stream(self: &RefPtr<Self>, err: Option<StreamError>) {
        if self.is_ended() {
            return;
        }
        self.source.set(SourceHandle::None);
        let Some(err) = err else {
            return self.finish_input();
        };
        let promise = match self.owed.get() {
            Owed::Result { promise, .. } => promise.value_or_empty(),
            _ => JSValue::ZERO,
        };
        let reason = (promise.as_promise()).map(|promise| err.to_js(promise.global()));
        self.fail_from_source(reason.unwrap_or_default());
    }

    pub(crate) fn finish_input(&self) {
        if !self.is_ended() {
            self.upload.with_mut(Upload::end);
            self.pending.end();
            self.send_ready();
        }
    }

    #[inline]
    fn write_chunk(&self, chunk: EncodedChunk<'_>, len: usize) -> Writable<'_> {
        let len = len as BlobSizeType;
        if self.is_ended() {
            let unreported = matches!(self.owed.get(), Owed::Unreported(_));
            return Writable::Owned(if unreported { len } else { 0 });
        }
        // Nothing of a context that stopped is sent, so nothing is taken: the writer waits for the abort.
        if !self.abort_handle.context_stopped() {
            let filled_a_part = self.upload.with_mut(|upload| match chunk {
                EncodedChunk::Bytes(bytes) => upload.write(bytes),
                EncodedChunk::Latin1(text) => upload.write_latin1(text),
                EncodedChunk::Utf16(text) => upload.write_utf16(text),
            });
            if filled_a_part {
                self.send_ready();
            }
            if !self.upload.get().has_backpressure() {
                return Writable::Owned(len);
            }
        }
        match self.source.get() {
            // `writer().write()` returns a number.
            SourceHandle::None => Writable::Owned(len),
            SourceHandle::ByteStream(_) => Writable::Backpressure(len),
            _ => {
                self.pending.set_result(Ok(len));
                Writable::Pending(&self.pending)
            }
        }
    }

    pub(crate) fn write(&self, data: &StreamResult<'_>) -> Writable<'_> {
        self.write_chunk(EncodedChunk::Bytes(data.slice()), data.slice().len())
    }
}

impl WrappedSink for NetworkSink {
    type Wrapped = RefPtr<Self>;
    fn wrapper_detached(this: &RefPtr<Self>) {
        // Not `Upload::end`: a part answered before the task runs would commit what there is.
        if !this.is_ended() {
            let task = bun_event_loop::Task::new::<WriterCollected>(this.clone());
            VirtualMachine::get().event_loop().enqueue_task(task);
        }
    }
}

impl JsSinkType for NetworkSink {
    const NAME: &'static str = "NetworkSink";

    fn memory_cost(&self) -> usize {
        self.upload.get().memory_cost()
    }

    fn write_bytes(&self, data: &StreamResult<'_>) -> Writable<'_> {
        self.write(data)
    }

    fn write_latin1(&self, data: &StreamResult<'_>) -> Writable<'_> {
        self.write_chunk(EncodedChunk::Latin1(data.slice()), data.slice().len())
    }

    fn write_utf16(&self, text: &[u16]) -> Writable<'_> {
        self.write_chunk(EncodedChunk::Utf16(text), size_of_val(text))
    }

    fn start(&self, _: Start, _: &bun_jsc::ScriptExecutionContext) -> sys::Result<()> {
        Ok(())
    }

    fn end(&self, _: &JSGlobalObject) -> sys::Result<()> {
        self.finish_input();
        Ok(())
    }

    fn end_from_js(&self, cx: &bun_jsc::JsThread<'_>) -> sys::Result<JSValue> {
        self.finish_input();
        if self.upload.get().is_finished() {
            let rejected = self.take_unreported(cx.global());
            if !self.has_unreported_error() {
                self.owed.set(Owed::Nothing);
            }
            return Ok(rejected.unwrap_or_else(|| JSValue::js_number(0.0)));
        }
        Ok(self.end_promise.value_or_init(cx.global()))
    }

    fn flush_from_js(&self, cx: &bun_jsc::JsThread<'_>, _wait: bool) -> sys::Result<JSValue> {
        if let Some(rejected) = self.take_unreported(cx.global()) {
            return Ok(rejected);
        }
        if !self.flush_promise.has_value() && self.upload.get().is_idle() {
            let zero = JSValue::js_number(0.0);
            return Ok(JSPromise::resolved_promise_value(cx.global(), zero));
        }
        Ok(self.flush_promise.value_or_init(cx.global()))
    }
}

impl ControlledSink for NetworkSink {
    fn to_any_sink(this: NonNull<Self>) -> AnyControlledSink {
        AnyControlledSink::NetworkSink(this)
    }

    fn close_with_error(&self, _: &JSGlobalObject, reason: JSValue) -> sys::Result<()> {
        if let Some(this) = self.self_ref() {
            this.fail_from_source(reason);
        }
        Ok(())
    }

    fn source(&self) -> &Cell<SourceHandle> {
        &self.source
    }
}
