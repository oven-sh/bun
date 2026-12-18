use core::cell::{Cell, OnceCell, RefCell, UnsafeCell};
use core::sync::atomic::Ordering;

use bun_boringssl as boringssl;
use bun_core::{IntrusiveField as _, MutableString, String as BunString};
use bun_event_loop::{ConcurrentTask::ConcurrentTask, Task, Taskable};
use bun_http as http;
use bun_http::Method;
use bun_http::request_trace::Event as TraceEvent;
use bun_http::{
    AsyncHTTP, CertificateInfo, FetchRedirect, HTTPClientResult, HTTPResponseMetadata, Headers,
    ThreadSafeStreamBuffer,
};
use bun_io::KeepAlive;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::bun_string_jsc;
use bun_jsc::debugger::AsyncTaskTracker;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    self as jsc, GlobalRef, JSGlobalObject, JSValue, JsCell, JsPtr, JsResult, StrongOptional,
};
use bun_ptr::{AliasableBox, CellExt as _, RefPtr, Unique, UniqueMut};
use bun_threading::guarded::GuardedLock;
use bun_threading::{Guarded, Mutex};
use bun_url::URL as ZigURL;

use crate::api::bun_x509 as X509;
use crate::generated_bindgen::fetch_tasklet::{
    Bun__FetchTasklet__onRejectRequestStream, Bun__FetchTasklet__onResolveRequestStream,
};
use crate::webcore::blob::BodyFacts;
use crate::webcore::blob::{Any as AnyBlob, Blob, SizeType as BlobSizeType, Store as BlobStore};
use crate::webcore::body::{self, Body, Value as BodyValue, ValueError as BodyValueError};
use crate::webcore::fetch::fetch_request_body_sink::FetchRequestBodySink;
use crate::webcore::fetch::fetch_trace::{self, FetchTrace, KeptForReaders};
use crate::webcore::readable_stream::{NativeRef, ReadableStream, Strong as ReadableStreamStrong};
use crate::webcore::response::HeadersRef;
use crate::webcore::sink::ReadableSinkController;
use crate::webcore::streams::EncodedChunk;
use crate::webcore::streams::{SourceHandle, StreamError, StreamResult, Writable};
use crate::webcore::{
    AbortSignal, BlobExt as _, ByteStream, DrainResult, InternalBlob, Response, SinkHandle,
};
use bun_jsc::AbortSignalRef;

// `bun_event_loop::JsResult` (cycle-broken erased error) — used by
// ConcurrentTask callbacks at the tier-3 layer.

use http::signals::BODY_HIGH_WATER_MARK;

use boringssl::c::OwnedX509;

#[path = "FetchDispatch.rs"]
mod fetch_dispatch;
pub(crate) use fetch_dispatch::{Dispatcher, FetchDispatch, select_dispatcher};

/// The HTTP thread had the last ref: the hop that drops it on the JS thread.
pub(crate) struct FetchTaskletDeinitHop;
impl Taskable for FetchTaskletDeinitHop {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTaskletDeinit;
    type Payload = RefPtr<FetchTasklet>;
    fn release_unrun(_: Self::Payload) {}
    /// Frees a tasklet; calls no script.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

/// The HTTP thread drained the request body's buffer: the hop that tells the sink, on the JS
/// thread.
pub(crate) struct FetchTaskletRequestDrain;
impl Taskable for FetchTaskletRequestDrain {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTaskletRequestDrain;
    type Payload = RefPtr<FetchTasklet>;
    fn release_unrun(_: Self::Payload) {}
    /// Enters no context.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

/// There are events to publish.
pub(crate) struct FetchTaskletTrace;
impl Taskable for FetchTaskletTrace {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTaskletTrace;
    type Payload = RefPtr<FetchTasklet>;
    fn release_unrun(tasklet: Self::Payload) {
        // It may be waiting for the headers of its next hop.
        tasklet.abort_transport();
    }
    /// `on_trace_events` enters it.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

/// The HTTP thread's ref, and how that thread reaches the JS thread.
struct HttpThreadRef {
    /// Owns one refcount.
    tasklet: JsPtr<FetchTasklet>,
    /// `None` for a request that stays on the JS thread, where teardown could wait for it forever.
    ticket: Option<jsc::Ticket>,
}

impl Drop for HttpThreadRef {
    fn drop(&mut self) {
        // SAFETY: `tasklet` owns one refcount, which moves into the `RefPtr`.
        let tasklet = unsafe { RefPtr::from_raw(self.tasklet.as_ptr()) };
        if let Some(last) = tasklet.drop_unless_last()
            && let Some(ticket) = &self.ticket
        {
            // It holds JSC handles, so it is freed on the JS thread.
            let task = ConcurrentTask::create::<FetchTaskletDeinitHop>(last);
            ticket.post(task);
        }
    }
}

/// Owned by the thread that the request is on.
#[derive(Default)]
struct HttpThreadState {
    /// `Some` from `queue` until `on_finish` or `on_shutdown`.
    http_ref: Option<HttpThreadRef>,
    async_http_id: u64,
    /// `scheduled_response_buffer` could not grow.
    is_out_of_memory: bool,
}

/// Shared by the HTTP thread, which stores results, and the JS thread, which consumes them.
#[derive(Default)]
struct Progress {
    result: HTTPClientResult<'static>,
    metadata: Option<HTTPResponseMetadata>,
    /// `None` while the ref is queued.
    js_ref: Option<JsThreadRef>,
    /// buffer used to stream response to JS
    scheduled_response_buffer: MutableString,
    /// Body bytes received that the garbage collector hasn't been told about.
    unreported_body_bytes: usize,
}

impl Progress {
    /// What is in `scheduled_response_buffer`, with the allocation if it is long.
    fn take_chunk(&mut self) -> StreamResult<'_> {
        let list = &mut self.scheduled_response_buffer.list;
        match (list.len() >= http::MIN_MOVED_BODY_LEN, self.result.has_more) {
            (true, true) => StreamResult::Owned(core::mem::take(list)),
            (true, false) => StreamResult::OwnedAndDone(core::mem::take(list)),
            (false, true) => StreamResult::Temporary(list),
            (false, false) => StreamResult::TemporaryAndDone(list),
        }
    }
}

/// Runs after the reactions to the `fetch()` promise, where a program that wants the body right
/// away asks for it.
pub(crate) struct FetchTaskletDelivered;
impl Taskable for FetchTaskletDelivered {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTaskletDelivered;
    type Payload = RefPtr<FetchTasklet>;
    fn release_unrun(_: Self::Payload) {}
    /// Calls no script.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}
impl FetchTaskletDelivered {
    pub(crate) fn run(this: &RefPtr<FetchTasklet>) {
        this.sync_body_unread();
        let mut progress = this.progress.lock();
        let unread_bytes =
            this.take_unread_bytes(&mut progress) + this.take_held_body_cost(&progress);
        drop(progress);
        let vm = VirtualMachine::get();
        vm.jsc_vm().report_extra_memory(unread_bytes);
    }
}

/// One for each tasklet, in `js_ref` or in the queue.
pub struct JsThreadRef(RefPtr<FetchTasklet>);

impl Taskable for FetchTasklet {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTasklet;
    type Payload = JsThreadRef;
    /// No other progress update follows one that does not run.
    fn release_unrun(_: Self::Payload) {}
    /// `on_progress_update` decides: a fetch whose context stopped reports nothing, and what is left
    /// of it is released there.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

bun_output::declare_scope!(FetchTasklet, visible);

/// Upper bound on the Content-Length-driven `reserve_exact` in `on_progress()`.
const SCHEDULED_PRERESERVE_MAX: usize = 256 * 1024 * 1024;
const GUESS_BEYOND_DOUBLING_MAX: usize = 32 * 1024 * 1024;

use http::signals::BodyReceiveMode;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Waiting {
    /// There is a `Response`, and more of its body is to come.
    Body,
    /// The certificate was refused, and the HTTP thread has yet to let go.
    Abort,
}

/// What becomes of `scheduled_response_buffer` after a delivery, failed or not.
enum ScheduledBuffer {
    Reset,
    Keep,
}

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub struct FetchTasklet {
    /// The JS controller holds a detachable back-pointer into it.
    sink: OnceCell<AliasableBox<FetchRequestBodySink>>,
    /// `None` before the request is built and in `drop`.
    async_http_id: Cell<Option<u64>>,
    /// Has the request in place of the HTTP thread, which then knows nothing under `async_http_id`.
    dispatch: OnceCell<RefPtr<FetchDispatch>>,
    method: http::MethodRef,
    progress: Guarded<Progress>,
    http_state: UnsafeCell<HttpThreadState>,
    pub global_this: GlobalRef,
    /// `global_this`, once `promise` no longer keeps it alive for the updates to come.
    realm: OnceCell<jsc::Weak<()>>,
    request_body: RefCell<HTTPRequestBody>,
    /// This side's ref; the HTTP thread holds the other.
    pub(crate) request_body_streaming_buffer: RefCell<Option<RefPtr<ThreadSafeStreamBuffer>>>,

    is_held_body_reported: Cell<bool>,
    /// response weak ref we need this to track the response JS lifetime
    response: RefCell<jsc::Weak<FetchTasklet>>,
    /// native response ref if we still need it when JS is discarted
    pub(crate) native_response: JsCell<Option<RefPtr<Response>>>,
    /// The response body stream while this tasklet is its producer.
    pub(crate) response_stream: crate::webcore::byte_stream::ProducerHold,
    headers_buf: Vec<u8>,
    /// `Content-Length` framing a streaming body; `write_request_data` counts against it.
    pub(crate) declared_request_body_len: Option<u64>,
    request_body_len_written: Cell<u64>,
    /// The count missed and `WriteMessageType::LengthMismatch` was sent.
    request_body_mismatched: Cell<bool>,
    promise: Cell<jsc::JSPromiseStrong>,
    concurrent_task: UnsafeCell<ConcurrentTask>,
    pub poll_ref: KeepAlive,

    /// This is url + proxy memory buffer and is owned by FetchTasklet
    /// We always clone url and proxy (if informed)
    url_proxy_buffer: Box<[u8]>,
    url_len: usize,

    /// The context whose script called `fetch()`, and its `signal` option.
    pub(crate) abort_handle: jsc::AbortHandleOf<Self>,
    route_follower: RouteFollower,
    timeout_error: Option<Box<TimeoutError>>,
    /// That context's id: the handle forgets its context once that stops.
    pub(crate) context: jsc::ContextId,
    pub(crate) signal_store: http::signals::Store,
    /// The failure that the queued update reports, after the bytes that arrived before it.
    deferred_failure: Cell<Option<http::Error>>,

    // must be stored because AbortSignal stores reason weakly
    abort_reason: StrongOptional,

    // custom checkServerIdentity
    pub(crate) check_server_identity: StrongOptional,
    /// The `Bun.FetchSession` of this request, kept from being collected (and
    /// closing its pool) while the request can still park a socket there.
    pub(crate) fetch_session: Option<super::fetch_session::SessionHold>,
    /// The session has the callback, and holds it; `fetch_session` holds the session.
    pub(crate) session_check_server_identity: bool,
    pub(crate) reject_unauthorized: bool,
    /// True for upgraded connections, HTTP/2 (DATA frames) and `Content-Length` framing.
    skip_chunked_framing: Cell<bool>,
    pub(crate) unix_socket_path: Box<[u8]>,
    waiting: Cell<Option<Waiting>>,
    is_waiting_request_stream_start: Cell<bool>,

    pub(crate) tracker: AsyncTaskTracker,
    trace: OnceCell<Box<FetchTrace>>,

    pub(crate) ref_count: bun_ptr::ThreadSafeRefCount<FetchTasklet>,
}

// Boxing `AnyBlob` is not viable: the `AnyBlob` arm is constructed/matched in
// `fetch.rs` and would require changes
// across files. The enum is also short-lived per-request, so the size cost is bounded.
#[allow(clippy::large_enum_variant)]
pub(crate) enum HTTPRequestBody {
    AnyBlob(AnyBlob),
    Sendfile(http::SendFile),
    ReadableStream(ReadableStreamStrong),
}

impl Default for HTTPRequestBody {
    fn default() -> Self {
        // `Blob` has no `const EMPTY`
        // (non-Copy fields), so use the runtime `Default` instead of a const.
        HTTPRequestBody::AnyBlob(AnyBlob::Blob(Blob::default()))
    }
}

impl HTTPRequestBody {
    /// The `Blob` of a body that `is_s3()` or is a file.
    pub(crate) fn blob(&self) -> &Blob {
        match self {
            HTTPRequestBody::AnyBlob(AnyBlob::Blob(blob)) => blob,
            _ => unreachable!("the body is not a Blob"),
        }
    }

    pub(crate) fn store(&self) -> Option<&BlobStore> {
        match self {
            HTTPRequestBody::AnyBlob(blob) => blob.store(),
            _ => None,
        }
    }

    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            HTTPRequestBody::AnyBlob(blob) => blob.slice(),
            _ => b"",
        }
    }

    fn take_sendfile(&mut self) -> Option<http::SendFile> {
        if let HTTPRequestBody::Sendfile(_) = self
            && let HTTPRequestBody::Sendfile(sendfile) = core::mem::take(self)
        {
            return Some(sendfile);
        }
        None
    }

    pub(crate) fn from_js(cx: &bun_jsc::JsThread<'_>, value: JSValue) -> JsResult<HTTPRequestBody> {
        if let Some(string) = value.as_string()
            && let Some(bytes) = string.rope_to_utf8(cx.global())
        {
            return Ok(HTTPRequestBody::AnyBlob(AnyBlob::InternalBlob(
                InternalBlob::from_string_bytes(bytes),
            )));
        }
        if let Some(form_data) = value.as_class_ref::<crate::webcore::DOMFormData>() {
            return match Blob::from_dom_form_data(cx.global(), &form_data) {
                Ok(blob) => Ok(HTTPRequestBody::AnyBlob(AnyBlob::Blob(blob))),
                Err(err) => Err(cx
                    .global()
                    .throw_value(super::system_type_error(&err, cx.global()))),
            };
        }
        // It threw if `value` is a stream that is disturbed or locked.
        let mut body_value = BodyValue::from_js(cx.global(), value)?;
        body_value.to_blob_if_in_memory();
        if let BodyValue::Locked(stream) = &mut body_value {
            return Ok(HTTPRequestBody::ReadableStream(core::mem::take(
                &mut stream.readable,
            )));
        }
        Ok(HTTPRequestBody::AnyBlob(body_value.use_as_any_blob()))
    }

    pub(crate) fn is_s3(&self) -> bool {
        match self {
            HTTPRequestBody::AnyBlob(blob) => blob.is_s3(),
            _ => false,
        }
    }

    pub(crate) fn has_content_type_from_user(&self) -> bool {
        match self {
            HTTPRequestBody::AnyBlob(blob) => blob.has_content_type_from_user(),
            _ => false,
        }
    }

    pub(crate) fn get_any_blob(&mut self) -> Option<&mut AnyBlob> {
        match self {
            HTTPRequestBody::AnyBlob(blob) => Some(blob),
            _ => None,
        }
    }

    pub(crate) fn has_body(&mut self) -> bool {
        match self {
            HTTPRequestBody::AnyBlob(blob) => blob.size() > 0,
            HTTPRequestBody::ReadableStream(stream) => stream.has(),
            HTTPRequestBody::Sendfile(_) => true,
        }
    }
}

jsc::impl_abort_handle_owner!(FetchTasklet, abort_handle, |this, cause| {
    // SAFETY: trait contract — `this` is live; JS thread.
    let this = unsafe { &*this };
    match cause {
        jsc::AbortCause::Signal(reason) => this.abort_listener(reason),
        jsc::AbortCause::ContextStopped(jsc::StopReason::VmTeardown) => {
            this.abort_task();
            drop(this.detach_native_request_body_sink());
        }
        // The VM keeps running, so the final progress update cancels the request body sink.
        jsc::AbortCause::ContextStopped(_) => this.abort_task(),
    }
});

/// Follows the `signal` of a dispatcher's route until the response has arrived.
struct RouteFollower {
    handle: jsc::AbortHandleOf<Self>,
}
bun_core::intrusive_field!(FetchTasklet, route_follower: RouteFollower);
jsc::impl_abort_handle_owner!(RouteFollower, handle, |this, cause| {
    // SAFETY: trait contract — `this` is live, and `get` derives it from the tasklet; JS thread.
    let tasklet = unsafe { &*FetchTasklet::from_field_ptr(this) };
    if let jsc::AbortCause::Signal(reason) = cause
        && !tasklet.signal_store.aborted.load(Ordering::Relaxed)
    {
        tasklet.abort_listener(reason);
    }
});

/// For a timer of a dispatcher's route.
pub(crate) struct TimeoutError {
    /// Its module keeps it alive.
    pub(crate) make: jsc::Weak<()>,
    /// Of the error that `fetch()` fails with. A dispatcher gets it as it is.
    pub(crate) is_cause: bool,
    pub(crate) made: StrongOptional,
}

impl TimeoutError {
    #[cold]
    fn make(&self, global: &JSGlobalObject, phase: http::Phase) -> JsResult<()> {
        let Some(make) = self.make.get() else {
            return Ok(());
        };
        let argument = JSValue::js_number_from_int32(phase as i32);
        let mut error = make.call(global, JSValue::UNDEFINED, &[argument])?;
        if error.is_object() {
            if self.is_cause {
                let is_body = phase == http::Phase::Body;
                let message = if is_body {
                    "terminated"
                } else {
                    "fetch failed"
                };
                let code = error.get(global, "code")?;
                error = fetch_dispatch::error_with_cause(global, &message, error, code);
            }
            self.made.set(global, error);
        }
        Ok(())
    }
}

pub(crate) fn when_unfollowed(cx: &mut JsScope<'_>, signal: JsLocal<'_>) -> JSValue {
    let global = cx.global();
    let promise = jsc::JSPromiseStrong::init(global);
    let value = promise.value();
    if let Some(signal) = AbortSignal::ref_from_js(signal.to_js()) {
        signal.when_unfollowed(Task::from_boxed(Box::new(FetchTaskletPromiseSettle {
            held: StrongOptional::create(JSValue::UNDEFINED, global),
            promise,
            global_object: GlobalRef::from(global),
            success: true,
            context: global.bun_vm().context_of_caller().id(),
        })));
    }
    value
}

impl Drop for FetchTasklet {
    fn drop(&mut self) {
        bun_output::scoped_log!(FetchTasklet, "deinit");
        self.ref_count.assert_no_refs();
        self.async_http_id.set(None);
        self.response.get_mut().clear();
        self.native_response.set(None);
        self.clear_stream_handlers();
        self.fetch_session = None;
        self.clear_abort_signal();
        self.clear_sink();
    }
}

impl FetchTasklet {
    #[inline]
    fn abort_signal(&self) -> Option<&AbortSignal> {
        self.abort_handle.signal()
    }

    /// True iff an attached AbortSignal has fired.
    #[inline]
    pub(crate) fn signal_aborted(&self) -> bool {
        self.abort_signal().is_some_and(|s| s.aborted())
    }

    fn take_request_stream_ref(&self) -> Option<RefPtr<Self>> {
        self.sink.get()?.task.take()
    }

    fn clear_sink(&self) {
        if let Some(sink) = self.sink.get() {
            let _stream_ref = sink.task.take();
            // `detach` may fire the controller's onClose; every terminal path here has already cleared it, so this just detaches the controller.
            sink.source.take().detach(&self.global_this);
        }
        self.request_body_streaming_buffer.take();
    }

    fn request_stream(&self) -> Option<ReadableStream> {
        match &*self.request_body.borrow() {
            HTTPRequestBody::ReadableStream(stream) => stream.get(),
            _ => None,
        }
    }

    fn set_abort_reason(&self, reason: JSValue) {
        self.abort_reason.set(&self.global_this, reason);
    }

    fn start_request_stream(self: &RefPtr<Self>) -> JsResult<()> {
        self.is_waiting_request_stream_start.set(false);
        debug_assert!(matches!(
            *self.request_body.borrow(),
            HTTPRequestBody::ReadableStream(_)
        ));
        let Some(stream) = self.request_stream() else {
            return Ok(());
        };
        if self.signal_aborted() {
            return stream.abort(&self.global_this);
        }

        let global_this = self.global_this;
        if stream.is_locked(&global_this) || stream.is_disturbed(&global_this) {
            let err = jsc::SystemError {
                code: BunString::static_(<&'static str>::from(
                    jsc::ErrorCode::ERR_STREAM_CANNOT_PIPE,
                )),
                message: BunString::static_("Stream already used, please create a new one"),
                ..Default::default()
            };
            let err_instance = err.to_error_instance(&global_this);
            err_instance.ensure_still_alive();
            self.write_end_request(Some(err_instance));
            return Ok(());
        }

        let sink: &FetchRequestBodySink = self
            .sink
            .get_or_init(|| AliasableBox::new(FetchRequestBodySink::new(self.clone())));
        let sink_handle = SinkHandle::FetchRequestBody(bun_ptr::BackRef::new(sink));

        // Native ByteStream/FileReader fast-path: wire the SinkHandle
        // directly, skipping the JS pump.
        match stream.wire_native_sink(&global_this, sink_handle, JSValue::UNDEFINED, |src| {
            sink.source.set(src);
        }) {
            crate::webcore::readable_stream::NativeWireResult::Wired => return Ok(()),
            crate::webcore::readable_stream::NativeWireResult::EndedInline(err) => {
                // The state that `end_from_stream` leaves it in.
                sink.ended.set(true);
                sink.source.set(SourceHandle::None);
                let _stream_ref = sink.task.take();
                let err_js = err.map(|err| {
                    let err_js = err.to_js(&global_this);
                    err_js.ensure_still_alive();
                    err_js
                });
                self.write_end_request(err_js);
                return Ok(());
            }
            crate::webcore::readable_stream::NativeWireResult::NotNative => {}
        }

        // SAFETY: the tasklet's `Drop` detaches `source` before it frees the sink.
        // `task` keeps the tasklet alive until the pump settles.
        let controller = unsafe { ReadableSinkController::create(&global_this, sink.into()) };
        let assignment_result = ReadableSinkController::assign_to_stream(
            &global_this,
            stream.value(),
            controller,
            &sink.source,
        );
        assignment_result.ensure_still_alive();

        if let Some(err) = assignment_result.to_error() {
            self.write_end_request(Some(err));
            self.clear_sink();
            sink.ended.set(true);
            sink.pending.discard();
            return Ok(());
        }

        if !assignment_result.is_empty_or_undefined_or_null() {
            if let Some(promise) = assignment_result.as_any_promise() {
                match promise.status() {
                    bun_jsc::js_promise::Status::Pending => {
                        assignment_result.then(
                            &global_this,
                            self.as_ptr(),
                            Bun__FetchTasklet__onResolveRequestStream,
                            Bun__FetchTasklet__onRejectRequestStream,
                        );
                    }
                    bun_jsc::js_promise::Status::Fulfilled => {
                        let _stream_ref = sink.task.take();
                        self.write_end_request(None);
                    }
                    bun_jsc::js_promise::Status::Rejected => {
                        promise.set_handled(global_this.vm());
                        let result = promise.result(global_this.vm());
                        let _stream_ref = sink.task.take();
                        self.write_end_request(Some(result));
                    }
                }
                return Ok(());
            }
        }

        // undefined/null: the stream drained synchronously inside assignToStream.
        let _stream_ref = sink.task.take();
        self.write_end_request(None);
        Ok(())
    }

    fn on_body_received(&self, progress: &mut Progress) -> JsResult<()> {
        // reset the buffer if we are streaming or if we are not waiting for bufferig anymore
        let (buffer, result) = self.deliver_body(progress);
        if let ScheduledBuffer::Reset = buffer {
            let list = &mut progress.scheduled_response_buffer.list;
            if list.capacity() > http::DECODED_BODY_RETAIN_CAP {
                *list = Vec::new();
            } else {
                list.clear();
            }
        }
        result
    }

    fn deliver_body(&self, progress: &mut Progress) -> (ScheduledBuffer, JsResult<()>) {
        use ScheduledBuffer::{Keep, Reset};
        let success = progress.result.is_success();
        let global_this = self.global_this;
        bun_output::scoped_log!(
            FetchTasklet,
            "onBodyReceived success={} has_more={}",
            success,
            progress.result.has_more
        );

        if !success {
            let err = self.on_reject(progress);
            return (Reset, self.fail_body(err, self.response_stream.take()));
        }

        // body can be marked as used but we still need to pipe the data
        if !progress.result.has_more {
            // Unhook before the final delivery so it cannot signal a producer that is done;
            // release after it so the bytes land in memory we still pin.
            if let Some(bytes) = self.response_stream.take() {
                bun_output::scoped_log!(FetchTasklet, "onBodyReceived response_stream done");
                bytes.size_hint.set(progress.size_hint());
                let delivered = bytes.try_on_data(progress.take_chunk());
                if delivered.is_err() {
                    return (Keep, self.fail_body_without_memory(progress, bytes));
                }
                return (Keep, Ok(()));
            }
        } else if let Some(bytes) = self.response_stream.bytes() {
            bun_output::scoped_log!(FetchTasklet, "onBodyReceived response_stream");
            bytes.size_hint.set(progress.size_hint());
            if bytes.try_on_data(progress.take_chunk()).is_err() {
                return (Reset, self.fail_body_without_memory(progress, bytes));
            }
            if self.response_stream.is_held() {
                self.after_body_chunk_delivered(&bytes);
            }
            return (Reset, Ok(()));
        }

        if let Some(response) = self.native_response.get().as_deref() {
            bun_output::scoped_log!(FetchTasklet, "onBodyReceived Current Response");
            let size_hint = progress.size_hint();
            response.set_size_hint(size_hint);
            if let Some(readable) = response.get_body_readable_stream() {
                bun_output::scoped_log!(
                    FetchTasklet,
                    "onBodyReceived CurrentResponse BodyReadableStream"
                );
                if let Some(bytes) = readable.source().bytes() {
                    if !progress.result.has_more {
                        response.detach_readable_stream(&global_this);
                    }
                    bytes.on_data(progress.take_chunk());

                    return (Reset, Ok(()));
                }
            }

            let body = response.get_body_value();
            // `BodyAbortListener::on_abort` may have set `Error` while this
            // callback was queued.
            if !matches!(body, BodyValue::Locked(_)) {
                return (Reset, Ok(()));
            }
            // we will reach here when not streaming, this is also the only case we dont wanna to reset the buffer
            if !progress.result.has_more {
                let scheduled_response_buffer =
                    core::mem::take(&mut progress.scheduled_response_buffer.list);
                bun_output::scoped_log!(
                    FetchTasklet,
                    "onBodyReceived body_value length={}",
                    scheduled_response_buffer.len()
                );
                progress.scheduled_response_buffer = MutableString::default();

                let context = self.global_this.bun_vm().context_of(self.context);
                let fulfilled = body.fulfill(
                    scheduled_response_buffer,
                    &self.global_this.js_thread(context),
                );
                return (Keep, fulfilled);
            }
            return (Keep, Ok(()));
        }
        (Reset, Ok(()))
    }

    fn fail_body(
        &self,
        mut err: BodyValueError,
        stream: Option<NativeRef<ByteStream>>,
    ) -> JsResult<()> {
        let global_this = self.global_this;
        let mut js_err = JSValue::ZERO;
        // if we are streaming update with error
        if let Some(bytes) = stream {
            js_err = err.to_js(&global_this);
            js_err.ensure_still_alive();
            bytes.on_data(StreamResult::Err(StreamError::JSValue(
                bun_jsc::strong::Optional::create(js_err, &global_this),
            )));
        }
        // No more of the body is delivered, so everything pending must settle
        // here: a still-streaming request-body sink does not exempt the
        // response body. Returning right after `sink.cancel()` used to
        // leave a buffered `arrayBuffer()`/`text()` promise pending
        // forever when a fetch with an in-flight streaming request body
        // was aborted mid-response.
        if self.sink.get().is_some() && js_err.is_empty() {
            js_err = err.to_js(&global_this);
            js_err.ensure_still_alive();
        }
        // if we are buffering resolve the promise
        if let Some(response) = self.native_response.get().as_deref() {
            // body value now owns the error
            let body = response.get_body_value();
            body.to_error_instance(err, &global_this)?;
        }
        // Cancel the request-body sink last: closing the sink signal fires
        // the controller's onClose synchronously, which can re-enter the
        // tasklet.
        if !js_err.is_empty() {
            self.cancel_request_body_sink(js_err);
        }
        Ok(())
    }

    /// `stream` could not take a chunk.
    #[cold]
    fn fail_body_without_memory(
        &self,
        progress: &mut Progress,
        stream: NativeRef<ByteStream>,
    ) -> JsResult<()> {
        self.response_stream.release();
        progress.result.fail = Some(bun_alloc::AllocError.into());
        let err = self.on_reject(progress);
        let result = self.fail_body(err, Some(stream));
        if progress.result.has_more {
            self.on_stream_cancelled();
        }
        result
    }

    /// Removes the failure from `result` if body bytes that arrived before it haven't been delivered yet.
    fn defer_failure_until_body_is_delivered(
        &self,
        progress: &mut Progress,
    ) -> Option<http::Error> {
        let fail = progress.result.fail?;
        // Without a Response yet, the failure has to build it so every consumer sees the error.
        if progress.scheduled_response_buffer.list.is_empty()
            || self.waiting.get() != Some(Waiting::Body)
        {
            return None;
        }
        // An abort ends the body right away.
        if self.abort_reason.has()
            || progress.result.abort_reason().is_some()
            || self.signal_store.aborted.load(Ordering::Relaxed)
        {
            return None;
        }
        progress.result.fail = None;
        progress.result.has_more = true;
        // The upload's `cancel()` runs after the body has the failure.
        progress.result.left_transport = false;
        Some(fail)
    }

    pub(crate) fn on_progress_update(JsThreadRef(this): JsThreadRef) -> JsResult<()> {
        jsc::mark_binding!();
        bun_output::scoped_log!(FetchTasklet, "onProgressUpdate");
        let vm = VirtualMachine::get();
        let realm = match this.realm.get().map(jsc::Weak::get) {
            // A `ShadowRealm`, or a file's under `bun test --isolate`. All that could read the body went with it.
            Some(None) => {
                // `FetchTrace::publish` is a function of the realm's and keeps it alive.
                debug_assert!(this.trace.get().is_none());
                this.abandon_response_body();
                return Ok(());
            }
            realm => realm.flatten(),
        };
        let _realm = jsc::EnsureStillAlive(realm.unwrap_or_default());
        // The response, the upload's pump and what they settle continue the script that fetched.
        let _context = vm.enter_context(this.context);
        // Rebound so that the ref is dropped before `_context`.
        let this = this;
        let mut progress = this.progress.lock();
        if let Some(http::Error::PhaseTimeout(phase)) = progress.result.fail
            && let Some(error) = &this.timeout_error
        {
            // It is script, which can do anything to this request.
            drop(progress);
            crate::dispatch::fold(error.make(&this.global_this, phase));
            progress = this.progress.lock();
        }
        let deferred_failure = if let Some(fail) = this.deferred_failure.take() {
            // Not deferred again: a buffered body keeps its bytes until the last update.
            progress.result.fail = Some(fail);
            progress.result.has_more = false;
            None
        } else if vm.script_allowed() {
            this.defer_failure_until_body_is_delivered(&mut progress)
        } else {
            None
        };
        let is_done = !progress.result.has_more;
        // Cloned: the HTTP thread can take the stored ref once the lock is released.
        let mut next_update = (!is_done).then(|| JsThreadRef(this.clone()));
        if deferred_failure.is_none() {
            progress.js_ref = next_update.take();
        }
        let mut failed = None;
        let result = this.update_progress(vm, progress, is_done, &mut failed);
        if let Some(update) = next_update {
            // This run delivered the bytes, and the HTTP thread is done. The next one fails the body.
            this.deferred_failure.set(deferred_failure);
            vm.event_loop().enqueue_task(Task::new::<Self>(update));
        }
        result?;
        if this.trace.get().is_some() {
            // What this update settled is heard of after this task.
            this.publish_trace_events()?;
            this.publish_trace_error(failed.as_ref())?;
        }
        Ok(())
    }

    pub(crate) fn on_trace_events(this: &RefPtr<FetchTasklet>) -> JsResult<()> {
        let _context = this.global_this.bun_vm().enter_context(this.context);
        this.publish_trace_events()
    }

    /// Must be called without the `progress` lock held.
    fn publish_trace_events(&self) -> JsResult<()> {
        let (global, id) = (self.global_this, self.async_http_id.get());
        let Some(trace) = self.trace.get() else {
            return Ok(());
        };
        let (events, publisher) = (&trace.events, trace.publisher());
        while let Some(event) = events.pop() {
            let published = match event {
                TraceEvent::Redirect(_) if self.signal_store.aborted.load(Ordering::Relaxed) => {
                    Ok(())
                }
                TraceEvent::Redirect(hop) => {
                    let (headers, published) = match publisher.next_hop(&global, &hop) {
                        Ok(headers) => (headers, Ok(())),
                        Err(err) => (None, Err(err)),
                    };
                    if let Some(id) = id {
                        events.follow_redirect(id, headers);
                    }
                    published
                }
                event => publisher.event(&global, event),
            };
            if published.is_err() {
                // Nothing is on its way to pop the rest.
                self.abort_task();
                return published;
            }
        }
        Ok(())
    }

    /// As [`Self::publish_trace_events`].
    fn publish_trace_error(&self, failed: Option<&Progress>) -> JsResult<()> {
        let global = self.global_this;
        let Some(trace) = self.trace.get() else {
            return Ok(());
        };
        if let Some(progress) = failed
            && global.bun_vm().script_allowed()
            && !trace.has_failed()
        {
            // Nobody else was left to hear of it.
            drop(self.on_reject(progress));
        }
        match trace.take_error() {
            Some((error, is_abort)) => trace.publisher().error(&global, error, is_abort),
            None => Ok(()),
        }
    }

    fn traced(&self, progress: &Progress, mut err: BodyValueError) -> BodyValueError {
        if let Some(trace) = self.trace.get() {
            let is_abort = progress.result.fail.is_none() || progress.result.is_abort();
            trace.remember_error(&self.global_this, err.to_js(&self.global_this), is_abort);
        }
        err
    }

    /// If a traced request failed, moves the final `Progress` into `failed`.
    fn update_progress(
        self: &RefPtr<Self>,
        vm: &VirtualMachine,
        mut lock: GuardedLock<'_, Progress, Mutex>,
        is_done: bool,
        failed: &mut Option<Progress>,
    ) -> JsResult<()> {
        let progress = &mut *lock;
        if is_done || progress.result.left_transport {
            self.route_follower.handle.unfollow();
        }
        // teardown forbade script: we cannot touch JS
        if !vm.script_allowed() {
            // The certificate will never be checked; release the parked
            // HTTP-thread socket instead of leaving it occupying an active
            // request slot until the idle timeout.
            if progress.result.certificate_info.take().is_some() {
                if let Some(id) = self.async_http_id.get() {
                    http::HTTPThread::schedule_shutdown(id);
                }
            }
            return Ok(());
        }

        if self.is_waiting_request_stream_start.get() && progress.result.can_stream {
            if progress.result.protocol != http::Protocol::Http1_1
                || self.declared_request_body_len.is_some()
            {
                self.skip_chunked_framing.set(true);
            }
            // Fails only if the VM is being stopped.
            self.start_request_stream()?;
            // Makes wpt-h2 number-chunk test deterministic.
            // `assign_to_stream` kicks off `await reader.read()`; an invalid
            // chunk type (e.g. a JS number) throws inside `sink.write` and lands in
            // `writeEndRequest` → `abort_reason` on the next microtask. Drain now so the
            // abort is observable below before we commit to resolving the Response.
            //
            // Only drain when this same progress tick would otherwise *resolve* the
            // promise (i.e. response metadata is already present). On the common
            // can_stream-only first progress (`metadata == None`) we early-return
            // right below anyway.
            //
            // Drain ONLY the JSC microtask queue, NOT Bun's `EventLoop::drain_microtasks`:
            // that additionally runs `release_weak_refs` + `deferred_tasks.run()`,
            // which is observable in `fetch-leak-test-fixture-5.js`'s post-batch
            // `heapStats().Promise` count for the streaming-body cases when a fast
            // loopback coalesces `can_stream` and `metadata` into one callback —
            // pushed the count over its 35-object threshold (#53208/#53214 flaky).
            // The JSC-only drain is `&self`, runs just promise reactions (sufficient
            // for the queued `endSink(err)` to land in `write_end_request` →
            // `abort_reason`), and leaves the Bun event loop untouched.
            if progress.metadata.is_some() && self.waiting.get() != Some(Waiting::Body) {
                vm.jsc_vm().drain_microtasks();
            }
        }

        let mut unread_bytes = 0;
        let has_response = self.waiting.get() == Some(Waiting::Body);
        let result = self.deliver_progress(progress, vm, &mut unread_bytes);
        if !is_done && self.realm.get().is_none() && !self.promise.read(|it| it.has_value()) {
            let global = self.global_this;
            (self.realm).get_or_init(|| jsc::Weak::create_passive(global.to_js_value(), &global));
        }
        if has_response {
            unread_bytes += self.take_held_body_cost(progress);
        }
        let left_transport = progress.result.left_transport;
        if is_done && progress.result.fail.is_some() && self.trace.get().is_some() {
            *failed = Some(core::mem::take(progress));
        }
        drop(lock);
        // The HTTP layer will not drain the request body again.
        if is_done {
            self.cancel_request_body_sink(JSValue::UNDEFINED);
            self.poll_ref.unref(bun_io::js_vm_ctx());
        } else if left_transport {
            self.release_request_body();
        }
        vm.jsc_vm().report_extra_memory(unread_bytes);
        result
    }

    fn release_request_body(&self) {
        self.close_request_body_sink();
        self.request_body_streaming_buffer.take();
        if matches!(*self.request_body.borrow(), HTTPRequestBody::AnyBlob(_)) {
            self.request_body.take();
        }
    }

    fn deliver_progress(
        self: &RefPtr<Self>,
        progress: &mut Progress,
        vm: &VirtualMachine,
        unread_bytes: &mut usize,
    ) -> JsResult<()> {
        let global_this = self.global_this;
        // if we already respond the metadata and still need to process the body
        if self.waiting.get() == Some(Waiting::Body) {
            // `scheduled_response_buffer` has two readers that both drain-and-reset:
            // this path (onBodyReceived) and `on_start_streaming`,
            // which runs once when JS first touches `res.body` and hands any already-
            // buffered bytes to the new ByteStream synchronously.
            //
            // That creates a stale-task race:
            //   1. HTTP thread `on_progress()` writes N bytes to the buffer (under mutex)
            //      and enqueues this onProgressUpdate task.
            //   2. Main thread: JS touches `res.body` -> `on_start_streaming` drains those
            //      N bytes and resets the buffer (under mutex).
            //   3. This task runs and finds the buffer empty.
            //
            // The task cannot be un-enqueued in step 2, and at schedule time (step 1)
            // the buffer was non-empty, so the only place the staleness is observable
            // is here when the task runs.
            //
            // Without this guard, `onBodyReceived` would call `ByteStream.onData` with
            // a zero-length non-terminal chunk. That resolves the reader's pending
            // pull with `len=0`; `native-readable.ts` `handleNumberResult(0)` does not
            // `push()`, so node:stream `state.reading` (set before the previous `_read()`
            // early-returned on `kPendingRead`) is never cleared, `_read()` is never
            // called again, and `pipeline(Readable.fromWeb(res.body), ...)` stalls
            // forever — eventually spinning at 100% CPU once `poll_ref` unrefs.
            if progress.scheduled_response_buffer.list.is_empty()
                && progress.result.has_more
                && progress.result.is_success()
            {
                return Ok(());
            }
            *unread_bytes = self.take_unread_bytes(progress);
            return self.on_body_received(progress);
        }
        // Run the user-supplied `checkServerIdentity` callback as soon as the
        // certificate arrives. The HTTP thread parks the connection after the
        // TLS handshake (`WaitingFor::CertCheck`) and does not transmit
        // the request until this check passes, so this block must run BEFORE
        // the metadata-less early return below — the parked connection's
        // first progress update carries only the certificate (no metadata, no
        // failure) and would otherwise be dropped, leaving the socket parked
        // until the idle timeout.
        if let Some(certificate_info) = progress.result.certificate_info.take() {
            // With `rejectUnauthorized: false` the callback still runs, like
            // Node's, but its verdict is not enforced.
            let verdict = self.run_check_server_identity(&certificate_info);
            if self.reject_unauthorized && !self.enforce_server_identity_verdict(progress, verdict)
            {
                bun_output::scoped_log!(FetchTasklet, "onProgressUpdate: aborted due certError");
                drop(certificate_info);
                // The shutdown of the parked socket is scheduled; all that is left is rejecting the promise.
                let strong_promise = self.promise.take();
                let promise_value = strong_promise.value_or_empty();
                if promise_value.is_empty_or_undefined_or_null() {
                    bun_output::scoped_log!(
                        FetchTasklet,
                        "onProgressUpdate: promise_value is null"
                    );
                    return Ok(());
                }
                // we need to abort the request
                let promise = promise_value.as_any_promise().unwrap();
                let tracker = self.tracker;
                let mut result = self.on_reject(progress);

                promise_value.ensure_still_alive();
                let r = promise.reject_with_async_stack(&global_this, result.to_js(&global_this));
                drop(result);

                tracker.did_dispatch(&global_this);
                return r;
            }
            drop(certificate_info);
            // checkServerIdentity passed: un-park the HTTP-thread connection
            // so the request is finally written to the now-verified peer. If
            // the connection already closed/failed the resume is a no-op
            // (the HTTP thread looks the request up by id).
            if let Some(id) = self.async_http_id.get() {
                http::HTTPThread::schedule_cert_check_resume(id);
            }
            // Fall through. The common case (certificate-only update) returns
            // at the metadata-less early return below; the #27275 coalesced
            // case — the connection failed after the handshake but before
            // response headers arrived, so the certificate_info from the
            // first progress update was merged into the later failure result
            // — falls through to the reject logic with `result.fail` set.
        }

        if progress.metadata.is_none() && progress.result.is_success() {
            return Ok(());
        }

        // if we abort because of cert error
        // we wait the Http Client because we already have the response
        // we just need to deinit
        if self.waiting.get() == Some(Waiting::Abort) {
            return Ok(());
        }
        let strong_promise = self.promise.take();
        let promise_value = strong_promise.value_or_empty();

        if promise_value.is_empty_or_undefined_or_null() {
            bun_output::scoped_log!(FetchTasklet, "onProgressUpdate: promise_value is null");
            return Ok(());
        }

        // WHATWG fetch: once the response head is available the promise
        // resolves; post-head failures (body decompression etc.) surface on
        // the body reader regardless of whether head+body arrived in one read.
        let success = progress.result.is_success() || progress.metadata.is_some();

        // Paired with the microtask drain after
        // startRequestStream above: the request-body sink may have set `abort_reason`
        // via writeEndRequest while the HTTP result is still a success — server HEADERS
        // raced ahead of the scheduled shutdown. Reject with that reason instead of
        // resolving a 200 Response. Makes wpt-h2 number-chunk test deterministic.
        if success && self.abort_reason.has() {
            let promise = promise_value.as_any_promise().unwrap();
            let tracker = self.tracker;
            // get_abort_error consumes abort_reason and clears the signal handler.
            let mut err = self.get_abort_error(progress).unwrap();
            promise_value.ensure_still_alive();
            let r = promise.reject_with_async_stack(&global_this, err.to_js(&global_this));
            drop(err);
            tracker.did_dispatch(&global_this);
            return r;
        }

        let tracker = self.tracker;
        tracker.will_dispatch(&global_this);
        let dispatch_cleanup = || {
            bun_output::scoped_log!(FetchTasklet, "onProgressUpdate: promise_value is not null");
            tracker.did_dispatch(&global_this);
        };

        let result = if success {
            let resolved = self.on_resolve(progress);
            // Cancel the request-body sink last (as on_body_received does):
            // closing the sink signal runs the user's cancel callback
            // synchronously, so the body error must already be stored.
            if progress.result.fail.is_some() && self.sink.get().is_some() {
                let mut err = self.on_reject(progress);
                let err_js = err.to_js(&global_this);
                err_js.ensure_still_alive();
                self.cancel_request_body_sink(err_js);
            }
            StrongOptional::create(resolved, &global_this)
        } else {
            // in this case we wanna a jsc.Strong.Optional so we just convert it
            let mut value = self.on_reject(progress);
            let err_js = value.to_js(&global_this);
            self.cancel_request_body_sink(err_js);
            // `to_js` leaves `value` in the `JSValue(Strong)` state. Move
            // that Strong out instead of allocating a
            // second one.
            let BodyValueError::JSValue(strong) = value else {
                unreachable!("ValueError::to_js leaves self in JSValue state");
            };
            strong
        };

        promise_value.ensure_still_alive();

        let holder = Box::new(FetchTaskletPromiseSettle {
            held: result,
            // we need the promise to be alive until the task is done
            promise: strong_promise,
            global_object: global_this,
            success,
            context: self.context,
        });
        vm.event_loop().enqueue_task(Task::from_boxed(holder));
        if self.waiting.get() == Some(Waiting::Body) {
            vm.event_loop()
                .enqueue_task(Task::new::<FetchTaskletDelivered>(self.clone()));
        }

        dispatch_cleanup();
        Ok(())
    }

    /// `Ok` when the callback approved the certificate; `Err(Some(error))`
    /// with the reason when it did not; `Err(None)` when it gave no verdict.
    fn run_check_server_identity(
        &self,
        certificate_info: &CertificateInfo,
    ) -> Result<(), Option<JSValue>> {
        let Some(check_server_identity) = self.check_server_identity_callback() else {
            return Err(None);
        };
        check_server_identity.ensure_still_alive();
        if certificate_info.cert.is_empty() {
            return Err(None);
        }
        let x509 = OwnedX509::from_der(&certificate_info.cert).ok_or(None)?;
        let global_object = self.global_this;
        let js_cert = X509::to_js(&x509, &global_object)
            .map_err(|e| Some(global_object.take_exception(e)))?;
        let js_hostname: JSValue =
            bun_string_jsc::create_utf8_for_js(&global_object, &certificate_info.hostname)
                .map_err(|e| Some(global_object.take_exception(e)))?;
        js_hostname.ensure_still_alive();
        js_cert.ensure_still_alive();
        let check_result = match check_server_identity.call(
            &global_object,
            JSValue::UNDEFINED,
            &[js_hostname, js_cert],
        ) {
            Ok(v) => v,
            Err(e) => return Err(Some(global_object.take_exception(e))),
        };
        if check_server_identity.call_may_have_been_dropped(&global_object) {
            return Err(None);
        }

        // > Returns <Error> object [...] on failure
        // Any object counts: a DOMException or a util.inherits() error is not an ErrorInstance cell.
        if check_result.is_object() && check_result.as_any_promise().is_none() {
            return Err(Some(check_result));
        }
        // Like Node, fail on any other truthy value, a Promise included: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1671-L1688
        if check_result.to_boolean() {
            let received = JSGlobalObject::determine_specific_type(&global_object, check_result)
                .map_err(|e| Some(global_object.take_exception(e)))?;
            return Err(Some(
                global_object
                    .err(
                        jsc::ErrorCode::INVALID_RETURN_VALUE,
                        format_args!(
                            "Expected undefined or an Error to be returned from the \"tls.checkServerIdentity\" function but got {received}."
                        ),
                    )
                    .to_js(),
            ));
        }
        // > On success, returns <undefined>
        Ok(())
    }

    /// Fail the request for a rejected certificate. Returns whether it may proceed.
    fn enforce_server_identity_verdict(
        &self,
        progress: &mut Progress,
        verdict: Result<(), Option<JSValue>>,
    ) -> bool {
        let Err(reason) = verdict else {
            return true;
        };
        if let Some(reason) = reason {
            self.set_abort_reason(reason);
        }
        // mark to wait until deinit
        self.waiting
            .set(progress.result.has_more.then_some(Waiting::Abort));
        self.abort_task();
        progress.result.fail = Some(http::Error::ERR_TLS_CERT_ALTNAME_INVALID);
        false
    }

    /// The request's own `checkServerIdentity`, else its session's.
    fn check_server_identity_callback(&self) -> Option<JSValue> {
        self.check_server_identity.get().or_else(|| {
            if !self.session_check_server_identity {
                return None;
            }
            self.fetch_session.as_ref()?.check_server_identity()
        })
    }

    fn get_abort_error(&self, progress: &Progress) -> Option<BodyValueError> {
        if self.abort_reason.has() {
            let out = self.abort_reason.take();
            self.clear_abort_signal();
            return Some(self.traced(progress, BodyValueError::JSValue(out)));
        }

        if let Some(signal) = self.abort_signal() {
            if let Some(reason) = signal.reason_if_aborted(&self.global_this) {
                // `AbortReason::to_body_value_error` lives in bun_jsc but
                // would forward-depend on bun_runtime; reconstruct the trivial
                // mapping at the call site (per AbortSignal.rs note).
                let out = match reason {
                    jsc::AbortReason::Common(r) => BodyValueError::AbortReason(r),
                    jsc::AbortReason::Js(v) => {
                        BodyValueError::JSValue(StrongOptional::create(v, &self.global_this))
                    }
                };
                self.clear_abort_signal();
                return Some(self.traced(progress, out));
            }
        }

        None
    }

    fn clear_abort_signal(&self) {
        self.abort_handle.unfollow();
    }

    fn on_reject(&self, progress: &Progress) -> BodyValueError {
        debug_assert!(progress.result.fail.is_some());
        bun_output::scoped_log!(FetchTasklet, "onReject");

        if let Some(err) = self.get_abort_error(progress) {
            return err;
        }

        let err = self.error_of_result(progress);
        self.traced(progress, err)
    }

    fn error_of_result(&self, progress: &Progress) -> BodyValueError {
        if let Some(made) = (self.timeout_error.as_ref()).and_then(|it| it.made.get()) {
            return BodyValueError::JSValue(StrongOptional::create(made, &self.global_this));
        }
        if let Some(reason) = progress.result.abort_reason() {
            return BodyValueError::AbortReason(reason);
        }

        let fail = progress.result.fail.unwrap();

        if fail == http::Error::RequestBodyNotReusable {
            return BodyValueError::TypeError(BunString::static_(
                "Request body is a ReadableStream and cannot be replayed for this redirect",
            ));
        }

        if fail == http::Error::ProxyConnectFailed {
            if let Some(metadata) = &progress.result.proxy_connect_response {
                let global_this = self.global_this;
                let error = Self::proxy_connect_error(&global_this, metadata)
                    .unwrap_or_else(|e| global_this.take_exception(e));
                return BodyValueError::JSValue(StrongOptional::create(error, &global_this));
            }
        }

        if fail == http::Error::RequestBodyLengthMismatch {
            let code = jsc::ErrorCode::ERR_HTTP_CONTENT_LENGTH_MISMATCH;
            let written = self.request_body_len_written.get();
            let global = &self.global_this;
            let err = match self.declared_request_body_len {
                Some(declared) => global
                    .err(
                        code,
                        format_args!(
                            "Request body of {written} bytes does not match the Content-Length of {declared}"
                        ),
                    )
                    .to_js(),
                None => global
                    .err(
                        code,
                        format_args!("The file became shorter while it was being uploaded"),
                    )
                    .to_js(),
            };
            return BodyValueError::JSValue(StrongOptional::create(err, &self.global_this));
        }

        // some times we don't have metadata so we also check the request's URL
        // Without the URL's userinfo: errors get logged.
        let href = match &progress.metadata {
            Some(metadata) => metadata.url(),
            None => &self.url_proxy_buffer[..self.url_len],
        };
        let path = BunString::clone_utf8(&ZigURL::parse(href).href_without_userinfo());

        // The hostname never resolved: report the resolver error (`ENOTFOUND`,
        // ...) with `syscall`/`hostname`, the same shape `node:dns` produces,
        // rather than a generic connect-failure message. `dns_error` is the
        // raw getaddrinfo(3) code and is nonzero on this path, so `getaddrinfo_error`
        // is always `Some`.
        if fail == http::Error::DNSResolveFailed {
            if let Some(dns_err) = bun_dns::getaddrinfo_error(progress.result.dns_error) {
                // `dns_hostname` is the owned copy of the exact name the
                // connect resolved (proxy or post-redirect target), captured
                // on the HTTP thread.
                let hostname: &[u8] = progress.result.dns_hostname.as_deref().unwrap_or(b"");
                let mut err = crate::dns_jsc::answer_jsc::system_error_with_syscall_and_hostname(
                    dns_err,
                    b"getaddrinfo",
                    hostname,
                );
                err.path = path;
                return BodyValueError::SystemTypeError(err);
            }
        }

        // Socket-level failures carry the errno name `node:net` would report.
        let code: &'static str = match fail {
            http::Error::ConnectionClosed => "ECONNRESET",
            http::Error::Timeout => "ETIMEDOUT",
            http::Error::ConnectionRefused => {
                progress.connect_errno_name().unwrap_or("ECONNREFUSED")
            }
            http::Error::FailedToOpenSocket => {
                progress.connect_errno_name().unwrap_or_else(|| fail.name())
            }
            http::Error::TLSHandshakeFailed => "EPROTO",
            _ => fail.name(),
        };

        let syscall = match fail {
            http::Error::ConnectionRefused => BunString::static_("connect"),
            http::Error::FailedToOpenSocket if progress.result.connect_errno.is_some() => {
                BunString::static_("connect")
            }
            _ => BunString::EMPTY,
        };

        let message = match fail {
            http::Error::ConnectionClosed => BunString::create_format(format_args!(
                "{code}: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()",
            )),
            http::Error::FailedToOpenSocket => BunString::create_format(format_args!(
                "{code}: Was there a typo in the url or port?"
            )),
            http::Error::TooManyRedirects => BunString::create_format(format_args!(
                "{code}: The response redirected too many times. For more information, pass `verbose: true` in the second argument to fetch()",
            )),
            http::Error::ConnectionRefused => BunString::create_format(format_args!(
                "{code}: Unable to connect. Is the computer able to access the url?"
            )),
            http::Error::TLSHandshakeFailed => BunString::create_format(format_args!(
                "{code}: The TLS handshake failed. Does the server speak TLS on this port?"
            )),
            http::Error::RedirectURLInvalid => BunString::create_format(format_args!(
                "{code}: Redirect URL in Location header is invalid."
            )),

            http::Error::Cert(http::CertError::UNABLE_TO_GET_ISSUER_CERT) => {
                BunString::static_("unable to get issuer certificate")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_GET_CRL) => {
                BunString::static_("unable to get certificate CRL")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_DECRYPT_CERT_SIGNATURE) => {
                BunString::static_("unable to decrypt certificate's signature")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_DECRYPT_CRL_SIGNATURE) => {
                BunString::static_("unable to decrypt CRL's signature")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY) => {
                BunString::static_("unable to decode issuer public key")
            }
            http::Error::Cert(http::CertError::CERT_SIGNATURE_FAILURE) => {
                BunString::static_("certificate signature failure")
            }
            http::Error::Cert(http::CertError::CRL_SIGNATURE_FAILURE) => {
                BunString::static_("CRL signature failure")
            }
            http::Error::Cert(http::CertError::CERT_NOT_YET_VALID) => {
                BunString::static_("certificate is not yet valid")
            }
            http::Error::Cert(http::CertError::CRL_NOT_YET_VALID) => {
                BunString::static_("CRL is not yet valid")
            }
            http::Error::Cert(http::CertError::CERT_HAS_EXPIRED) => {
                BunString::static_("certificate has expired")
            }
            http::Error::Cert(http::CertError::CRL_HAS_EXPIRED) => {
                BunString::static_("CRL has expired")
            }
            http::Error::Cert(http::CertError::ERROR_IN_CERT_NOT_BEFORE_FIELD) => {
                BunString::static_("format error in certificate's notBefore field")
            }
            http::Error::Cert(http::CertError::ERROR_IN_CERT_NOT_AFTER_FIELD) => {
                BunString::static_("format error in certificate's notAfter field")
            }
            http::Error::Cert(http::CertError::ERROR_IN_CRL_LAST_UPDATE_FIELD) => {
                BunString::static_("format error in CRL's lastUpdate field")
            }
            http::Error::Cert(http::CertError::ERROR_IN_CRL_NEXT_UPDATE_FIELD) => {
                BunString::static_("format error in CRL's nextUpdate field")
            }
            http::Error::Cert(http::CertError::OUT_OF_MEM) => BunString::static_("out of memory"),
            http::Error::Cert(http::CertError::DEPTH_ZERO_SELF_SIGNED_CERT) => {
                BunString::static_("self signed certificate")
            }
            http::Error::Cert(http::CertError::SELF_SIGNED_CERT_IN_CHAIN) => {
                BunString::static_("self signed certificate in certificate chain")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_GET_ISSUER_CERT_LOCALLY) => {
                BunString::static_("unable to get local issuer certificate")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_VERIFY_LEAF_SIGNATURE) => {
                BunString::static_("unable to verify the first certificate")
            }
            http::Error::Cert(http::CertError::CERT_CHAIN_TOO_LONG) => {
                BunString::static_("certificate chain too long")
            }
            http::Error::Cert(http::CertError::CERT_REVOKED) => {
                BunString::static_("certificate revoked")
            }
            http::Error::Cert(http::CertError::INVALID_CA) => {
                BunString::static_("invalid CA certificate")
            }
            http::Error::Cert(http::CertError::INVALID_NON_CA) => {
                BunString::static_("invalid non-CA certificate (has CA markings)")
            }
            http::Error::Cert(http::CertError::PATH_LENGTH_EXCEEDED) => {
                BunString::static_("path length constraint exceeded")
            }
            http::Error::Cert(http::CertError::PROXY_PATH_LENGTH_EXCEEDED) => {
                BunString::static_("proxy path length constraint exceeded")
            }
            http::Error::Cert(http::CertError::PROXY_CERTIFICATES_NOT_ALLOWED) => {
                BunString::static_(
                    "proxy certificates not allowed, please set the appropriate flag",
                )
            }
            http::Error::Cert(http::CertError::INVALID_PURPOSE) => {
                BunString::static_("unsupported certificate purpose")
            }
            http::Error::Cert(http::CertError::CERT_UNTRUSTED) => {
                BunString::static_("certificate not trusted")
            }
            http::Error::Cert(http::CertError::CERT_REJECTED) => {
                BunString::static_("certificate rejected")
            }
            http::Error::Cert(http::CertError::APPLICATION_VERIFICATION) => {
                BunString::static_("application verification failure")
            }
            http::Error::Cert(http::CertError::SUBJECT_ISSUER_MISMATCH) => {
                BunString::static_("subject issuer mismatch")
            }
            http::Error::Cert(http::CertError::AKID_SKID_MISMATCH) => {
                BunString::static_("authority and subject key identifier mismatch")
            }
            http::Error::Cert(http::CertError::AKID_ISSUER_SERIAL_MISMATCH) => {
                BunString::static_("authority and issuer serial number mismatch")
            }
            http::Error::Cert(http::CertError::KEYUSAGE_NO_CERTSIGN) => {
                BunString::static_("key usage does not include certificate signing")
            }
            http::Error::Cert(http::CertError::UNABLE_TO_GET_CRL_ISSUER) => {
                BunString::static_("unable to get CRL issuer certificate")
            }
            http::Error::Cert(http::CertError::UNHANDLED_CRITICAL_EXTENSION) => {
                BunString::static_("unhandled critical extension")
            }
            http::Error::Cert(http::CertError::KEYUSAGE_NO_CRL_SIGN) => {
                BunString::static_("key usage does not include CRL signing")
            }
            http::Error::Cert(http::CertError::KEYUSAGE_NO_DIGITAL_SIGNATURE) => {
                BunString::static_("key usage does not include digital signature")
            }
            http::Error::Cert(http::CertError::UNHANDLED_CRITICAL_CRL_EXTENSION) => {
                BunString::static_("unhandled critical CRL extension")
            }
            http::Error::Cert(http::CertError::INVALID_EXTENSION) => {
                BunString::static_("invalid or inconsistent certificate extension")
            }
            http::Error::Cert(http::CertError::INVALID_POLICY_EXTENSION) => {
                BunString::static_("invalid or inconsistent certificate policy extension")
            }
            http::Error::Cert(http::CertError::NO_EXPLICIT_POLICY) => {
                BunString::static_("no explicit policy")
            }
            http::Error::Cert(http::CertError::DIFFERENT_CRL_SCOPE) => {
                BunString::static_("Different CRL scope")
            }
            http::Error::Cert(http::CertError::UNSUPPORTED_EXTENSION_FEATURE) => {
                BunString::static_("Unsupported extension feature")
            }
            http::Error::Cert(http::CertError::UNNESTED_RESOURCE) => {
                BunString::static_("RFC 3779 resource not subset of parent's resources")
            }
            http::Error::Cert(http::CertError::PERMITTED_VIOLATION) => {
                BunString::static_("permitted subtree violation")
            }
            http::Error::Cert(http::CertError::EXCLUDED_VIOLATION) => {
                BunString::static_("excluded subtree violation")
            }
            http::Error::Cert(http::CertError::SUBTREE_MINMAX) => {
                BunString::static_("name constraints minimum and maximum not supported")
            }
            http::Error::Cert(http::CertError::UNSUPPORTED_CONSTRAINT_TYPE) => {
                BunString::static_("unsupported name constraint type")
            }
            http::Error::Cert(http::CertError::UNSUPPORTED_CONSTRAINT_SYNTAX) => {
                BunString::static_("unsupported or invalid name constraint syntax")
            }
            http::Error::Cert(http::CertError::UNSUPPORTED_NAME_SYNTAX) => {
                BunString::static_("unsupported or invalid name syntax")
            }
            http::Error::Cert(http::CertError::CRL_PATH_VALIDATION_ERROR) => {
                BunString::static_("CRL path validation error")
            }
            http::Error::Cert(http::CertError::SUITE_B_INVALID_VERSION) => {
                BunString::static_("Suite B: certificate version invalid")
            }
            http::Error::Cert(http::CertError::SUITE_B_INVALID_ALGORITHM) => {
                BunString::static_("Suite B: invalid public key algorithm")
            }
            http::Error::Cert(http::CertError::SUITE_B_INVALID_CURVE) => {
                BunString::static_("Suite B: invalid ECC curve")
            }
            http::Error::Cert(http::CertError::SUITE_B_INVALID_SIGNATURE_ALGORITHM) => {
                BunString::static_("Suite B: invalid signature algorithm")
            }
            http::Error::Cert(http::CertError::SUITE_B_LOS_NOT_ALLOWED) => {
                BunString::static_("Suite B: curve not allowed for this LOS")
            }
            http::Error::Cert(http::CertError::SUITE_B_CANNOT_SIGN_P_384_WITH_P_256) => {
                BunString::static_("Suite B: cannot sign P-384 with P-256")
            }
            http::Error::Cert(http::CertError::EMAIL_MISMATCH) => {
                BunString::static_("Email address mismatch")
            }
            http::Error::Cert(http::CertError::IP_ADDRESS_MISMATCH) => {
                BunString::static_("IP address mismatch")
            }
            http::Error::Cert(http::CertError::INVALID_CALL) => {
                BunString::static_("Invalid certificate verification context")
            }
            http::Error::Cert(http::CertError::STORE_LOOKUP) => {
                BunString::static_("Issuer certificate lookup error")
            }
            http::Error::Cert(http::CertError::NAME_CONSTRAINTS_WITHOUT_SANS) => {
                BunString::static_("Issuer has name constraints but leaf has no SANs")
            }
            http::Error::Cert(http::CertError::UNKNOWN_CERTIFICATE_VERIFICATION_ERROR) => {
                BunString::static_("unknown certificate verification error")
            }

            _ => BunString::create_format(format_args!(
                "{code} fetching \"{path}\". For more information, pass `verbose: true` in the second argument to fetch()",
            )),
        };

        let fetch_error = jsc::SystemError {
            code: BunString::static_(code),
            message,
            path,
            syscall,
            ..Default::default()
        };

        if matches!(fail, http::Error::Cert(_)) {
            // Node's fetch reports the TLS error as `.cause`.
            let global = &self.global_this;
            let cause = fetch_error.clone().to_error_instance(global);
            let err_js = fetch_error.to_type_error_instance(global);
            err_js.put(global, b"cause", cause);
            return BodyValueError::JSValue(StrongOptional::create(err_js, global));
        }

        BodyValueError::SystemTypeError(fetch_error)
    }

    /// `ERR_PROXY_TUNNEL` with the `status`, `statusText` and `headers` of the
    /// proxy's reply to CONNECT.
    fn proxy_connect_error(
        global_this: &JSGlobalObject,
        response: &HTTPResponseMetadata,
    ) -> JsResult<JSValue> {
        let error = global_this
            .err(
                jsc::ErrorCode::PROXY_TUNNEL,
                format_args!(
                    "Proxy refused to open a tunnel: {} {}",
                    response.status_code(),
                    bstr::BStr::new(response.status_text()),
                ),
            )
            .to_js();
        error.put(
            global_this,
            b"status".as_slice(),
            JSValue::js_number_from_int32(response.status_code() as i32),
        );
        error.put(
            global_this,
            b"statusText".as_slice(),
            bun_string_jsc::create_utf8_for_js(global_this, response.status_text())?,
        );
        let headers = HeadersRef::create_from_headers(response.headers());
        error.put(
            global_this,
            b"headers".as_slice(),
            headers.to_js(global_this),
        );
        Ok(error)
    }

    pub(crate) fn on_readable_stream_available(
        &self,
        source: &jsc::WrapperGuard<'_, crate::webcore::byte_stream::Source>,
    ) {
        self.response_stream.hold(source);
        self.each_kept_for_readers(|kept| kept.tie_to(source.to_js()));
    }

    fn each_kept_for_readers(&self, visit: impl Fn(&KeptForReaders)) {
        if let Some(trace) = self.trace.get() {
            visit(&trace.stores);
        }
        if let Some(dispatch) = self.dispatch.get() {
            visit(&dispatch.control);
            visit(&dispatch.stores);
        }
    }

    pub(crate) fn on_start_streaming(&self) -> DrainResult {
        // A body consumer is attaching; keep the process alive until the
        // body finishes (undone in `on_progress_update` when `is_done`), or
        // until the stream parks unread (`park_body_stream`).
        self.poll_ref.ref_(bun_io::js_vm_ctx());

        let mut progress = self.progress.lock();
        let size_hint = progress.size_hint() as usize;
        let drained = core::mem::take(&mut progress.scheduled_response_buffer.list);
        drop(progress);

        // After the take, not before: a chunk the HTTP thread appends (and pauses for) in
        // between would otherwise reach the stream with its task finding the buffer empty, and
        // nothing left to undo that pause. Unconditional: also flushes body bytes the client
        // holds that arrived with no follow-up read (`receive_resumed`).
        self.signal_store.receive_on_demand();
        self.schedule_receive_resume();

        if drained.is_empty() {
            DrainResult::EstimatedSize(size_hint)
        } else {
            DrainResult::Owned {
                list: drained,
                size_hint,
            }
        }
    }

    /// Unhook from the response ByteStream (the stream can outlive us in JS). Touches no JS cell.
    fn clear_stream_handlers(&self) {
        self.response_stream.release();
    }

    /// reader.cancel() / body.cancel(): the server has to see the close (Node, Deno and browsers
    /// abort too). A failed sink write reaches here from inside `on_body_received`.
    pub(crate) fn on_stream_cancelled(&self) {
        if self.trace.get().is_some() || self.dispatch.get().is_some() {
            self.stay_alive_until_done();
        }
        self.abort_task();
        self.abandon_response_body();
    }

    /// `SourceHandle::consumer_collected`: the stream's wrapper was swept, so nothing
    /// can read the rest of the body. Inside a GC sweep, like `on_response_finalize`.
    pub(crate) fn on_body_stream_collected(&self) {
        bun_output::scoped_log!(FetchTasklet, "onBodyStreamCollected");
        self.abandon_response_body();
    }

    pub(crate) fn on_stream_drained(&self) {
        self.sync_body_unread();
        self.unpark_body_stream();
        self.resume_receive();
    }

    pub(crate) fn sync_body_unread(&self) {
        self.set_body_unread(
            self.signal_store.body_receive_mode() != BodyReceiveMode::BufferAll
                && !self.response_stream.has_consumer(),
        );
    }

    /// What a dropped `Response` keeps alive, so it counts toward the next collection. A consumer reports what it makes of the bytes.
    fn take_unread_bytes(&self, progress: &mut Progress) -> usize {
        let bytes = core::mem::take(&mut progress.unreported_body_bytes);
        if self.signal_store.body_unread.load(Ordering::Relaxed) {
            bytes
        } else {
            0
        }
    }

    /// Only the collector ends a held body that nobody reads.
    fn take_held_body_cost(&self, progress: &Progress) -> usize {
        /// About what a decoder, its input and `scheduled_response_buffer` take.
        const HELD_BODY_COST: usize = 1024 * 1024;

        if progress.result.has_more
            && progress.result.left_transport
            && self.signal_store.body_receive_mode() == BodyReceiveMode::Paused
            && !self.is_held_body_reported.replace(true)
        {
            HELD_BODY_COST
        } else {
            0
        }
    }

    fn set_body_unread(&self, unread: bool) {
        let flag = &self.signal_store.body_unread;
        if flag.load(Ordering::Relaxed) != unread {
            flag.store(unread, Ordering::Relaxed);
            self.schedule_receive_resume();
        }
    }

    fn resume_receive(&self) {
        if self.signal_store.unpause_receive() {
            self.schedule_receive_resume();
        }
    }

    /// A native sink was wired to the stream: something waits for bytes again.
    pub(crate) fn on_consumer_attached(&self) {
        self.set_body_unread(false);
        self.unpark_body_stream();
    }

    /// The other half of this rule is in `on_progress` (HTTP thread).
    fn after_body_chunk_delivered(&self, bytes: &crate::webcore::ByteStream) {
        use crate::webcore::byte_stream::AfterDelivery;
        bun_output::scoped_log!(
            FetchTasklet,
            "afterBodyChunkDelivered buffered={}",
            bytes.buffered_len()
        );
        match self.response_stream.after_delivery(bytes) {
            AfterDelivery::Resume => self.resume_receive(),
            AfterDelivery::Pause => self.signal_store.pause_receive(),
            AfterDelivery::Park => {
                self.signal_store.pause_receive();
                self.park_body_stream();
            }
        }
    }

    fn park_body_stream(&self) {
        if self.response_stream.park() {
            bun_output::scoped_log!(FetchTasklet, "parkBodyStream");
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
    }

    fn unpark_body_stream(&self) {
        if self.response_stream.unpark() {
            bun_output::scoped_log!(FetchTasklet, "unparkBodyStream");
            self.poll_ref.ref_(bun_io::js_vm_ctx());
        }
    }

    pub(crate) fn on_start_buffering(&self) {
        self.stay_alive_until_done();
        self.set_body_unread(false);
        // A dispatcher hears of every read.
        if self.signal_store.receive_all() || self.dispatch.get().is_some() {
            self.schedule_receive_resume();
        }
    }

    /// That of `fetch()`, or of `text()` and the like on a body without a stream.
    fn has_only_a_promise(&self) -> bool {
        self.promise.read(|it| it.has_value())
            || !self.response_stream.is_held()
                && (self.native_response.get().as_deref()).is_some_and(
                    |it| matches!(it.get_body_value(), BodyValue::Locked(it) if it.promise.is_some()),
                )
    }

    fn forget_promise_of_body(&self) {
        if let Some(response) = self.native_response.get().as_deref()
            && let BodyValue::Locked(locked) = response.get_body_value()
        {
            (locked.body_source, locked.promise) = (None, None);
        }
    }

    fn stay_alive_until_done(&self) {
        self.poll_ref.ref_(bun_io::js_vm_ctx());
        self.each_kept_for_readers(|kept| kept.root(&self.global_this));
    }

    fn schedule_receive_resume(&self) {
        if let Some(dispatch) = self.dispatch.get() {
            dispatch.wake();
        } else if let Some(id) = self.async_http_id.get() {
            http::HTTPThread::schedule_receive_resume(id);
        }
    }

    fn to_body_value(&self, progress: &mut Progress) -> BodyValue {
        if let Some(err) = self.get_abort_error(progress) {
            return BodyValue::Error(err);
        }
        if progress.result.fail.is_some() {
            // Head received but body failed in the same callback; surface on
            // the body so this matches the split-read `on_body_received` path.
            return BodyValue::Error(self.on_reject(progress));
        }
        let facts = BodyFacts::decoded_from(progress.result.decoded_from);
        if self.waiting.get() == Some(Waiting::Body) {
            let mut pending = body::PendingValue::new(&self.global_this);
            pending.facts = facts;
            pending.size_hint = progress.size_hint();
            pending.body_source = Some(body::BodySourceHandle::FetchResponseBody(
                bun_ptr::BackRef::new(self),
            ));
            return BodyValue::Locked(pending);
        }

        let scheduled_response_buffer = core::mem::take(&mut progress.scheduled_response_buffer);
        let response = BodyValue::InternalBlob(InternalBlob {
            bytes: scheduled_response_buffer.list,
            facts,
        });
        progress.scheduled_response_buffer = MutableString::default();

        response
    }

    /// <https://fetch.spec.whatwg.org/#main-fetch>: HEAD responses and null body
    /// statuses have no body. Not 101: the HTTP client only accepts it for a
    /// requested upgrade, and the upgraded connection is then the body.
    fn response_body_is_null(&self, status_code: u16) -> bool {
        (crate::server::http_status_text::is_null_body(status_code) && status_code != 101)
            || self.method == Method::HEAD
    }

    /// Content the server frames anyway (a 205 with content) is dropped and the connection
    /// closed. `waiting` stays `None`: nothing may reach this body.
    fn null_body_value(&self, progress: &mut Progress) -> BodyValue {
        progress.scheduled_response_buffer = MutableString::default();
        if progress.result.has_more {
            if let Some(trace) = self.trace.get() {
                trace.events.push(TraceEvent::ResponseEnd);
            }
            self.abandon_response_body();
        }
        BodyValue::Null
    }

    fn to_response(&self, progress: &mut Progress) -> Response {
        bun_output::scoped_log!(FetchTasklet, "toResponse");
        debug_assert!(progress.metadata.is_some());
        // at this point we always should have metadata
        let metadata = progress.metadata.as_ref().unwrap();
        // reshaped for borrowck — capture metadata fields before to_body_value() takes `progress`
        let headers = HeadersRef::create_from_headers(metadata.headers());
        if progress.result.decoded_from.is_compressed() {
            headers.set_body_facts(BodyFacts::decoded_from(progress.result.decoded_from));
        }
        let status_code = metadata.status_code() as u16;
        // Fast path: when the wire reason phrase matches the canonical text for
        // this status code, store a StaticEncodedSlice and skip the WTF allocation.
        let status_text = match crate::server::http_status_text::get(status_code)
            .map(|t| &t[4..])
            .filter(|canon| *canon == metadata.status_text())
        {
            Some(canon) => BunString::static_(canon),
            None => BunString::clone_utf8(metadata.status_text()),
        };
        let url = BunString::clone_utf8(metadata.url());
        let redirected = progress.result.redirected;
        let body = if self.response_body_is_null(status_code) {
            self.null_body_value(progress)
        } else {
            self.waiting
                .set(progress.result.has_more.then_some(Waiting::Body));
            self.to_body_value(progress)
        };
        Response::init(
            crate::webcore::response::Init {
                headers: Some(headers),
                status_code,
                status_text,
                ..Default::default()
            },
            Body::new(body),
            url,
            redirected,
        )
    }

    /// Nothing will read the rest of the body: abort the transport, let go of the loop and of the
    /// response; `on_progress` drops whatever still arrives. Safe inside a GC sweep
    /// (`on_response_finalize`, `on_body_stream_collected`): no JS cell is touched; the
    /// request-body sink is left for `clear_sink()` in `drop()`.
    fn abandon_response_body(&self) {
        bun_output::scoped_log!(FetchTasklet, "abandonResponseBody");
        self.signal_store.abandon();
        self.abort_transport();
        // Subscribers are told with the last update.
        if self.trace.get().is_none() {
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
        self.clear_stream_handlers();
        self.response.borrow().clear();
        self.native_response.set(None);
    }

    fn on_resolve(&self, progress: &mut Progress) -> JSValue {
        bun_output::scoped_log!(FetchTasklet, "onResolve");
        let response = RefPtr::new(self.to_response(progress));
        // The fetch() promise is about to resolve; from here the paused
        // transport should not by itself keep the event loop alive. The body
        // consumer hooks (`on_start_streaming`, `on_start_buffering`) re-ref if the caller reads the body.
        if self.waiting.get() == Some(Waiting::Body) {
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
        let global_this = self.global_this;
        let wrapper = response.clone().wrap(&global_this);
        let response_js = wrapper.to_js();
        response_js.ensure_still_alive();
        self.response.replace(jsc::Weak::create(
            response_js,
            &global_this,
            jsc::WeakRefType::FetchResponse,
            self,
        ));
        if self.waiting.get() == Some(Waiting::Body) {
            self.each_kept_for_readers(|kept| kept.tie_to(response_js));
        }
        self.native_response.set(Some(response));
        // Response-owned listener so abort still errors the body after this tasklet detaches its own.
        if let Some(signal) = self.abort_signal() {
            Response::attach_abort_signal(&wrapper, &global_this, signal, self.context);
        }
        response_js
    }

    fn get(
        cx: &bun_jsc::JsThread<'_>,
        fetch_options: FetchOptions,
        promise: jsc::JSPromiseStrong,
    ) -> (RefPtr<FetchTasklet>, Box<AsyncHTTP<'static>>) {
        let mut fetch_tasklet = Box::new(FetchTasklet {
            sink: Default::default(),
            async_http_id: Default::default(),
            dispatch: Default::default(),
            method: fetch_options.method,
            progress: Default::default(),
            http_state: Default::default(),
            global_this: GlobalRef::from(cx.global()),
            realm: Default::default(),
            request_body: fetch_options.body.into(),
            request_body_streaming_buffer: Default::default(),
            is_held_body_reported: Default::default(),
            response: Default::default(),
            native_response: JsCell::new(None),
            response_stream: Default::default(),
            headers_buf: fetch_options.headers.buf,
            declared_request_body_len: None,
            request_body_len_written: Default::default(),
            request_body_mismatched: Default::default(),
            promise: promise.into(),
            concurrent_task: Default::default(),
            poll_ref: KeepAlive::default(),
            url_proxy_buffer: fetch_options.url_proxy_buffer,
            url_len: fetch_options.url_len,
            abort_handle: jsc::AbortHandle::for_owner::<FetchTasklet>(),
            timeout_error: fetch_options.timeout_error,
            route_follower: RouteFollower {
                handle: jsc::AbortHandle::for_owner(),
            },
            context: cx.context().id(),
            signal_store: http::signals::Store::unclaimed(),
            deferred_failure: Default::default(),
            abort_reason: Default::default(),
            check_server_identity: fetch_options.check_server_identity,
            fetch_session: fetch_options.fetch_session,
            session_check_server_identity: fetch_options.session_check_server_identity,
            reject_unauthorized: fetch_options.reject_unauthorized,
            skip_chunked_framing: fetch_options.upgraded_connection.into(),
            unix_socket_path: fetch_options.unix_socket_path,
            waiting: Cell::new(None),
            is_waiting_request_stream_start: Default::default(),
            tracker: AsyncTaskTracker::init(cx.vm()),
            trace: Default::default(),
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
        });

        fetch_tasklet.tracker.did_schedule(cx.global());

        let env = cx.vm().env_loader();
        // Capture the proxy env so the HTTP thread can re-resolve per redirect
        // hop (`HTTPClient::reevaluate_proxy_for_redirect`). `ProxySettings`
        // owns copies of the env values, so a later `process.env.HTTP_PROXY =
        // ...` on the JS thread cannot invalidate them mid-request.
        let proxy_settings = match fetch_options.proxy {
            _ if fetch_options.dispatcher.is_some() => None,
            ProxyPolicy::Direct => None,
            ProxyPolicy::Explicit { respect_no_proxy } => {
                let href = &fetch_tasklet.url_proxy_buffer[fetch_options.url_len..];
                http::ProxySettings::from_explicit(href, env, respect_no_proxy)
            }
            // A unix socket is the whole route; the proxy env never applies to it.
            ProxyPolicy::Env if !fetch_tasklet.unix_socket_path.is_empty() => None,
            ProxyPolicy::Env => http::ProxySettings::from_env(env),
        };

        let body = fetch_tasklet.request_body.get_mut();
        let sendfile = body.take_sendfile();
        let is_stream = matches!(body, HTTPRequestBody::ReadableStream(_));
        // An upgraded connection tunnels its "body", so those bytes are not counted.
        if is_stream && !fetch_options.upgraded_connection {
            fetch_tasklet.declared_request_body_len = fetch_options.stream_framing.content_length();
        }

        let fetch_tasklet = RefPtr::from(fetch_tasklet);
        // SAFETY: the request is dropped before the HTTP thread's ref on the tasklet, and `release_request_body` frees
        // the body only after the request has released it.
        let (tasklet, request_body_slice): (&'static FetchTasklet, &'static [u8]) = unsafe {
            let tasklet = &*fetch_tasklet.as_ptr();
            (tasklet, (*tasklet.request_body.as_ptr()).slice())
        };

        let signal_store = &tasklet.signal_store;
        // The callback keeps a request on HTTP/1.1. Under `rejectUnauthorized:
        // false` its verdict is not enforced, so a request pinned to h2/h3
        // goes ahead without it.
        let advisory_on_pinned_protocol = !fetch_tasklet.reject_unauthorized
            && matches!(
                fetch_options.forced_protocol,
                Some(http::Protocol::Http2 | http::Protocol::Http3)
            );
        if (fetch_tasklet.check_server_identity.has()
            || fetch_tasklet.session_check_server_identity)
            && !advisory_on_pinned_protocol
        {
            signal_store.cert_errors.store(true, Ordering::Relaxed);
        }

        // This task gets queued on the HTTP thread.
        let url = ZigURL::parse(&tasklet.url_proxy_buffer[..fetch_options.url_len]);
        // `url` is moved into `AsyncHTTP::init`; capture the one
        // post-move query (`is_http()`, debug-assert only) up front.
        let url_is_http = url.is_http();

        let mut http = AsyncHTTP::init(
            fetch_options.method,
            url.into(),
            fetch_options.headers.entries,
            tasklet.headers_buf.as_slice().into(),
            request_body_slice,
            fetch_options.redirect_type,
            http::async_http::Options {
                proxy_settings,
                proxy_headers: fetch_options.proxy_headers,
                signals: Some(signal_store.to_with_backpressure()),
                unix_socket_path: Some(&tasklet.unix_socket_path),
                disable_timeout: Some(fetch_options.disable_timeout),
                idle_timeout_seconds: fetch_options.idle_timeout_seconds,
                phase_timeouts: fetch_options.phase_timeouts,
                disable_keepalive: Some(fetch_options.disable_keepalive),
                disable_decompression: Some(fetch_options.disable_decompression),
                max_redirects: fetch_options.max_redirects,
                reject_unauthorized: Some(fetch_options.reject_unauthorized),
                verbose: Some(fetch_options.verbose),
                tls_props: fetch_options.ssl_config,
                compress: fetch_options.compress,
                pool: fetch_options.pool,
                bypass_pool: fetch_options.bypass_pool,
            },
        );
        fetch_tasklet
            .async_http_id
            .set(Some(http.client.async_http_id));
        // enable streaming the write side
        http.client.flags.is_streaming_request_body = is_stream;
        http.client.flags.forced_protocol = fetch_options.forced_protocol;
        http.client.flags.unfinished_stream = http::UnfinishedStream::Accept;
        if fetch_options.upgraded_connection {
            http.client.expect_upgrade();
        }
        fetch_tasklet.is_waiting_request_stream_start.set(is_stream);
        if is_stream {
            let buffer = ThreadSafeStreamBuffer::new();
            fetch_tasklet
                .request_body_streaming_buffer
                .replace(Some(buffer.clone()));
            http.request_body = http::HTTPRequestBody::Stream(http::http_request_body::Stream {
                buffer: Some(buffer),
                ended: false,
                framing: fetch_options.stream_framing,
            });
        }
        // TODO is this necessary? the http client already sets the redirect type,
        // so manually setting it here seems redundant
        if fetch_options.redirect_type != FetchRedirect::Follow {
            http.client.remaining_redirect_count = 0;
        }

        // we want to return after headers are received
        signal_store.header_progress.store(true, Ordering::Relaxed);

        if let Some(sendfile) = sendfile {
            debug_assert!(url_is_http || fetch_options.dispatcher.is_some());
            debug_assert!(!matches!(fetch_options.proxy, ProxyPolicy::Explicit { .. }));
            http.request_body = http::HTTPRequestBody::Sendfile(sendfile);
        }

        if let Some(signal) = fetch_options.signal {
            // SAFETY: the tasklet is heap-allocated and drops its handle with itself.
            unsafe { jsc::AbortHandle::follow_owner(fetch_tasklet.as_ptr(), signal) };
        }
        if let Some(signal) = fetch_options.signal_of_route {
            // SAFETY: as above.
            unsafe {
                let follower: *mut RouteFollower = Self::field_of(fetch_tasklet.as_ptr());
                jsc::AbortHandle::follow_owner(follower, signal)
            };
        }
        (fetch_tasklet, http)
    }

    pub(crate) fn abort_listener(&self, reason: JSValue) {
        bun_output::scoped_log!(FetchTasklet, "abortListener");
        reason.ensure_still_alive();
        self.set_abort_reason(reason);
        self.abort_task();
        if let Some(trace) = self.trace.get() {
            // The body is rejected before the last update.
            crate::dispatch::fold(trace.publisher().abort(&self.global_this, reason));
        }
        if let Some(dispatch) = self.dispatch.get() {
            dispatch.leave(&self.global_this, reason);
        }
        if self.sink.get().is_some() {
            self.cancel_request_body_sink(reason);
            return;
        }
        // Abort fired before the HTTP thread asked for the body, so the
        // ReadableStream was never wired into a sink. Cancel it directly so
        // the underlying source's cancel(reason) callback still observes the
        // signal's reason (https://fetch.spec.whatwg.org/#abort-fetch step 5).
        self.cancel_waiting_request_stream(reason);
    }

    fn cancel_waiting_request_stream(&self, reason: JSValue) {
        if self.is_waiting_request_stream_start.get() {
            self.is_waiting_request_stream_start.set(false);
            if let Some(stream) = self.request_stream()
                && self.global_this.bun_vm().script_allowed()
            {
                crate::dispatch::fold(stream.cancel_with_reason(&self.global_this, reason));
            }
        }
    }

    /// This is ALWAYS called from the main thread
    pub(crate) fn resume_request_data_stream(this: &RefPtr<FetchTasklet>) {
        bun_output::scoped_log!(FetchTasklet, "resumeRequestDataStream");
        if !this.signal_aborted() {
            if let Some(sink) = this.sink.get() {
                sink.on_drain(&this.global_this);
            }
        }
    }

    /// The HTTP thread decides: only it knows whether a followed redirect already dropped the body.
    fn report_content_length_mismatch(&self, written: u64) {
        self.request_body_len_written.set(written);
        self.request_body_mismatched.set(true);
        if let Some(id) = self.async_http_id.get() {
            http::HTTPThread::schedule_request_write(
                id,
                http::http_thread::WriteMessageType::LengthMismatch,
            );
        }
    }

    /// Called from `FetchRequestBodySink::write_*`; `high_water_mark` is the
    /// sink's configured HWM so the backpressure threshold tracks
    /// `start({ highWaterMark })`.
    pub(crate) fn write_request_data(
        self: &RefPtr<Self>,
        data: EncodedChunk<'_>,
        high_water_mark: usize,
    ) -> Writable<'static> {
        if self.signal_aborted() || self.request_body_mismatched.get() {
            return Writable::Done;
        }
        // An empty chunk is a no-op on every framing path. It must not reach
        // the chunked framer below, which would serialize it as "0\r\n\r\n",
        // the chunked-body TERMINATOR (RFC 9112 section 7.1), ending the
        // message mid-upload. It must also never report Backpressure: nothing
        // gets buffered, so the HTTP thread's on_drain (what resumes a
        // paused sink) can never fire, and the upload stalls forever.
        let utf8_len = data.utf8_len();
        bun_output::scoped_log!(FetchTasklet, "writeRequestData {}", utf8_len);
        if utf8_len == 0 {
            return Writable::Owned(0);
        }
        // A surplus byte would sit where a keep-alive peer parses the next request.
        if let Some(declared) = self.declared_request_body_len {
            let written = self
                .request_body_len_written
                .get()
                .saturating_add(utf8_len as u64);
            if written > declared {
                self.report_content_length_mismatch(written);
                return Writable::Err(bun_sys::Error::from_code(
                    bun_sys::E::ECANCELED,
                    bun_sys::Tag::write,
                ));
            }
            self.request_body_len_written.set(written);
        }
        if self.trace.get().is_some() {
            self.trace_sent_chunk(&data);
        }
        let len = utf8_len as BlobSizeType;
        let Some(thread_safe_stream_buffer) = &*self.request_body_streaming_buffer.borrow() else {
            return Writable::Done;
        };
        // Mutex guards `buffer` against the HTTP thread; released when `locked` drops.
        let mut locked = thread_safe_stream_buffer.lock();
        let stream_buffer = &mut *locked;

        // dont have backpressure so we will schedule the data to be written
        // if we have backpressure the onWritable will drain the buffer
        let needs_schedule = stream_buffer.is_empty();
        if self.skip_chunked_framing.get() {
            data.append_utf8_into(&mut stream_buffer.list);
        } else {
            //16 is the max size of a hex number size that represents 64 bits + 2 for the \r\n
            let mut formated_size_buffer = [0u8; 18];
            use std::io::Write;
            let formated_size = {
                let mut cursor = &mut formated_size_buffer[..];
                write!(cursor, "{:x}\r\n", utf8_len).expect("unreachable");
                let written = 18 - cursor.len();
                &formated_size_buffer[..written]
            };
            stream_buffer.ensure_unused_capacity(formated_size.len() + utf8_len + 2);
            stream_buffer.write_assume_capacity(formated_size);
            data.append_utf8_into(&mut stream_buffer.list);
            stream_buffer.write_assume_capacity(b"\r\n");
        }

        let result = if stream_buffer.size() >= high_water_mark {
            Writable::Backpressure(len)
        } else {
            Writable::Owned(len)
        };

        if needs_schedule {
            // wakeup the http thread to write the data
            http::HTTPThread::schedule_request_write(
                self.async_http_id.get().unwrap(),
                http::http_thread::WriteMessageType::Data,
            );
        }

        // pause the stream if we hit the high water mark
        result
    }

    #[cold]
    fn trace_sent_chunk(self: &RefPtr<Self>, data: &EncodedChunk<'_>) {
        let Some(trace) = self.trace.get() else {
            return;
        };
        let mut needs_task = false;
        if trace.events.wants_sent_chunks() {
            let mut chunk = Vec::new();
            data.append_utf8_into(&mut chunk);
            needs_task = (trace.events).push(TraceEvent::BodyChunkSent(chunk.into()));
        }
        if self.declared_request_body_len == Some(self.request_body_len_written.get()) {
            needs_task |= trace.events.push(TraceEvent::DeclaredLengthSent);
        }
        if needs_task {
            let task = self.clone();
            let event_loop = self.global_this.bun_vm().event_loop();
            event_loop.enqueue_task(Task::new::<FetchTaskletTrace>(task));
        }
    }

    pub(crate) fn write_end_request(&self, err: Option<JSValue>) {
        bun_output::scoped_log!(FetchTasklet, "writeEndRequest hasError? {}", err.is_some());
        if self.request_body_mismatched.get() {
            // The pump ending on the `Writable::Err` the mismatch gave it; already reported.
            return;
        }
        if let Some(js_error) = err {
            if self.signal_store.aborted.load(Ordering::Relaxed) || self.abort_reason.has() {
                return;
            }
            if !js_error.is_undefined_or_null() {
                self.set_abort_reason(js_error);
            }
            self.abort_task();
        } else {
            if self.signal_store.aborted.load(Ordering::Relaxed) {
                return;
            }
            // Short of the announced length, the peer would wait for the rest forever.
            let written = self.request_body_len_written.get();
            if let Some(declared) = self.declared_request_body_len
                && written < declared
            {
                self.report_content_length_mismatch(written);
                return;
            }
            if !self.skip_chunked_framing.get() {
                // Using chunked transfer encoding, send the terminating chunk
                let Some(buffer) = &*self.request_body_streaming_buffer.borrow() else {
                    return;
                };
                buffer
                    .lock()
                    .write(http::END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY);
            }
            if let Some(id) = self.async_http_id.get() {
                http::HTTPThread::schedule_request_write(
                    id,
                    http::http_thread::WriteMessageType::End,
                );
            }
        }
    }

    fn abort_task(&self) {
        if self.abort_transport() {
            self.tracker.did_cancel(&self.global_this);
        }
    }

    /// Idempotent: an AbortSignal, VM teardown and `abandon_response_body` can all reach here for
    /// the same fetch. Only the first enqueues a shutdown. No JS.
    fn abort_transport(&self) -> bool {
        if self.signal_store.aborted.swap(true, Ordering::Relaxed) {
            return false;
        }
        if let Some(dispatch) = self.dispatch.get() {
            dispatch.wake();
        } else if let Some(id) = self.async_http_id.get() {
            http::HTTPThread::schedule_shutdown(id);
        }
        true
    }

    /// Cancel an in-flight request-body sink: stores the abort reason, aborts
    /// the HTTP task, and closes the sink.
    pub(crate) fn cancel_request_body_sink(&self, reason: JSValue) {
        if self.sink.get().is_none_or(|sink| sink.ended.get()) {
            return;
        }
        if !reason.is_empty_or_undefined_or_null() && !self.abort_reason.has() {
            self.set_abort_reason(reason);
        }
        self.abort_task();
        self.close_request_body_sink();
    }

    /// Fires the controller's onClose, which cancels the upstream ReadableStream reader.
    fn close_request_body_sink(&self) {
        let Some(sink) = self.sink.get().filter(|sink| !sink.ended.get()) else {
            return;
        };
        sink.ended.set(true);
        let is_native = matches!(
            sink.source.get(),
            SourceHandle::ByteStream(_) | SourceHandle::FileReader(_)
        );
        sink.pending.end();
        sink.source.get().close(None);
        if is_native {
            // No pump promise will settle. This may be the last ref.
            drop(sink.task.take());
        }
    }

    /// Ends a request body sink that's wired to a native source. VM teardown drops the progress
    /// update without running it and destroys the source without ending its sink. A sink fed by
    /// a JS pump is finalized by its controller cell instead.
    fn detach_native_request_body_sink(&self) -> Option<RefPtr<Self>> {
        let sink = self.sink.get()?;
        if sink.ended.get()
            || !matches!(
                sink.source.get(),
                SourceHandle::ByteStream(_) | SourceHandle::FileReader(_)
            )
        {
            return None;
        }
        sink.ended.set(true);
        sink.source.take().detach(&self.global_this);
        sink.task.take()
    }

    pub(crate) fn queue(
        cx: &bun_jsc::JsThread<'_>,
        fetch_options: FetchOptions,
        promise: jsc::JSPromiseStrong,
    ) -> JsResult<()> {
        http::http_thread::init(&http::http_thread::InitOpts::default());
        let dispatcher = fetch_options.dispatcher;
        let (tasklet, mut request) = Self::get(cx, fetch_options, promise);
        let node = tasklet.as_ptr();

        tasklet.poll_ref.ref_(bun_io::js_vm_ctx());
        let js_ref = JsThreadRef(tasklet.clone());
        // SAFETY: the tasklet is not shared with another thread yet, its abort handle is dropped with it, and nothing
        // else accesses `http_state`.
        let mut http_state = unsafe {
            (*node).progress.get_mut().js_ref = Some(js_ref);
            jsc::AbortHandle::arm_owner(node, cx.context());
            Unique::from_raw(UnsafeCell::raw_get(&raw const (*node).http_state))
        };
        let ready = |tasklet: RefPtr<Self>, ticket, request: Box<AsyncHTTP<'static>>| {
            // SAFETY: only dereferenced while `HttpThreadRef`, which owns this refcount, is live, and on another
            // thread only if that has a ticket.
            let tasklet = unsafe { JsPtr::new(tasklet.into_non_null()) };
            http_state.http_ref = Some(HttpThreadRef { tasklet, ticket });
            http_state.async_http_id = request.client.async_http_id;
            request.with_owner(http_state)
        };
        if let Some(dispatcher) = dispatcher {
            // Not traced: what a dispatcher sends, it publishes.
            let request = ready(tasklet.clone(), None, request);
            return FetchDispatch::start(cx.global(), &tasklet, request, dispatcher);
        }
        let traced = match fetch_trace::hook(cx.global()) {
            Some(hook) => tasklet.start_trace(cx.global(), hook, &mut request),
            None => Ok(()),
        };
        if traced.is_err() {
            tasklet.abort_task();
            // The caller does not get it.
            let promise = tasklet.promise.read(|it| it.value_or_empty());
            if let Some(promise) = promise.as_any_promise() {
                promise.set_handled(cx.global().vm());
            }
        }
        http::HTTPThread::schedule([ready(tasklet, Some(cx.vm().ticket()), request)]);
        traced
    }

    /// A subscriber can abort the request, which fails when it starts then.
    #[cold]
    fn start_trace(
        &self,
        global: &JSGlobalObject,
        hook: JSValue,
        request: &mut AsyncHTTP<'static>,
    ) -> JsResult<()> {
        let trace = FetchTrace::new(global, hook)?;
        let headers = trace.publisher().first_hop(global, request)?;
        (trace.stores).set(global, jsc::cpp::Bun__currentAsyncLocalStores(global));
        request.set_trace(trace.events.clone(), headers);
        let _ = self.trace.set(trace);
        Ok(())
    }
}

impl Progress {
    fn size_hint(&self) -> BlobSizeType {
        match self.result.body_size {
            http::BodySize::ContentLength(n) => n as BlobSizeType,
            http::BodySize::TotalReceived(n) => n as BlobSizeType,
            http::BodySize::Unknown => 0,
        }
    }

    fn connect_errno_name(&self) -> Option<&'static str> {
        self.result.connect_errno.map(Into::into)
    }
}

impl HttpThreadState {
    const HOLDS_REF: &str = "fetch on the HTTP thread holds a ref";

    fn http_ref(&self) -> &HttpThreadRef {
        self.http_ref.as_ref().expect(Self::HOLDS_REF)
    }

    fn post<T: Taskable<Payload = RefPtr<FetchTasklet>>>(&self) {
        let http_ref = self.http_ref();
        // SAFETY: `http_ref` owns one refcount. The new ref is only posted to the JS thread.
        let tasklet = unsafe { RefPtr::init_ref(http_ref.tasklet.as_ptr()) };
        let ticket = http_ref.ticket.as_ref().expect(Self::HOLDS_REF);
        ticket.post(ConcurrentTask::create::<T>(tasklet));
    }
}

impl http::RequestOwner for HttpThreadState {
    fn on_finish(
        mut self: Unique<Self>,
        request: http::FinishedRequest,
        result: HTTPClientResult<'_>,
    ) {
        drop(request);
        self.reborrow().on_progress(result);
        drop(self.http_ref.take());
    }

    /// Only reached if the request's VM was not torn down: teardown waits for its tickets.
    fn on_shutdown(mut self: Unique<Self>) {
        let http_ref = self.http_ref.take().expect(Self::HOLDS_REF);
        // SAFETY: `http_ref` owns one refcount, and outlives the guard.
        let mut progress = unsafe { &(*http_ref.tasklet.as_ptr()).progress }.lock();
        progress.scheduled_response_buffer = MutableString::default();
        // Not the last ref: `http_ref` owns one.
        progress.js_ref = None;
    }

    fn on_drain(self: UniqueMut<'_, Self>) {
        self.post::<FetchTaskletRequestDrain>();
    }

    fn on_trace(self: UniqueMut<'_, Self>) {
        self.post::<FetchTaskletTrace>();
    }

    fn on_progress(mut self: UniqueMut<'_, Self>, mut result: HTTPClientResult<'_>) {
        let tasklet = self.http_ref().tasklet.as_ptr();
        // SAFETY: `http_ref` owns one refcount. `js_ref` is only posted to the JS thread.
        let (signal_store, progress, node) = unsafe {
            (
                &(*tasklet).signal_store,
                &(*tasklet).progress,
                &(*tasklet).concurrent_task,
            )
        };
        // Before the lock, so that it is freed after the unlock.
        let body_owned = core::mem::take(&mut result.body_owned);
        let mut lock = progress.lock();
        let progress = &mut *lock;

        bun_output::scoped_log!(
            FetchTasklet,
            "callback success={} receive_mode={:?} has_more={} bytes={}",
            result.is_success(),
            signal_store.body_receive_mode(),
            result.has_more,
            result.body.len()
        );

        let prev_metadata = progress.result.metadata.take();
        let prev_cert_info = progress.result.certificate_info.take();
        let prev_can_stream = progress.result.can_stream;
        // `result.body` borrows the HTTP thread's scratch buffer, or the bytes are in
        // `body_owned`. Capture both; the stored copy keeps neither.
        let body: &[u8] = result.body;
        progress.result = result.without_borrowed_body();
        // can_stream is a one-shot signal to start the request body stream; don't let a
        // later coalesced result clobber it before the JS thread sees it.
        progress.result.can_stream = progress.result.can_stream || prev_can_stream;

        // Preserve pending certificate info if it was preovided in the previous update.
        if progress.result.certificate_info.is_none() {
            if let Some(cert_info) = prev_cert_info {
                progress.result.certificate_info = Some(cert_info);
            }
        }

        // metadata should be provided only once
        if let Some(metadata) = progress.result.metadata.take().or(prev_metadata) {
            bun_output::scoped_log!(FetchTasklet, "added callback metadata");
            if progress.metadata.is_none() {
                progress.metadata = Some(metadata);
            }

            progress.result.metadata = None;
        }

        let success = progress.result.is_success();

        if signal_store.body_receive_mode() == BodyReceiveMode::Abandoned {
            if progress.scheduled_response_buffer.list.capacity() > 0 {
                progress.scheduled_response_buffer = MutableString::default();
            }
            if success && progress.result.has_more {
                return;
            }
        } else if success && !self.is_out_of_memory {
            // Not what HTTP/2 and HTTP/3 deliver after the pause: every collection puts off JSC's sweeper, which runs the finalizer that stops it.
            if signal_store.body_receive_mode() != BodyReceiveMode::Paused {
                progress.unreported_body_bytes += body.len().max(body_owned.len());
            }
            let scheduled = &mut progress.scheduled_response_buffer;
            if body.is_empty() && !body_owned.is_empty() && scheduled.list.is_empty() {
                scheduled.list = body_owned;
            } else {
                let chunk = if body.is_empty() {
                    body_owned.as_slice()
                } else {
                    body
                };
                // Grow to Content-Length once so the per-packet append below
                // doesn't leave the ~2x doubling over-capacity that the
                // ArrayBuffer would adopt. Only for a consumer that wants the whole body.
                if signal_store.body_receive_mode() == BodyReceiveMode::BufferAll {
                    if let http::BodySize::ContentLength(n) = progress.result.body_size {
                        let (n, len) = (n.min(SCHEDULED_PRERESERVE_MAX), scheduled.list.len());
                        let needed = len + chunk.len();
                        let likely = progress.result.likely_len_of_rest.map(|rest| {
                            let rest = rest.clamp(needed / 2, needed + GUESS_BEYOND_DOUBLING_MAX);
                            needed + if progress.result.has_more { rest } else { 0 }
                        });
                        if n.max(needed) > scheduled.list.capacity() {
                            let additional = n.max(likely.unwrap_or(0)).saturating_sub(len);
                            let _ = scheduled.list.try_reserve_exact(additional);
                        }
                    }
                }
                if scheduled.list.try_reserve(chunk.len()).is_ok() {
                    scheduled.list.extend_from_slice(chunk);
                    let mut exact = Vec::new();
                    if !progress.result.has_more
                        && progress.result.likely_len_of_rest.is_some()
                        && scheduled.list.len() < scheduled.list.capacity() / 2
                        && exact.try_reserve_exact(scheduled.list.len()).is_ok()
                    {
                        exact.extend_from_slice(&scheduled.list);
                        scheduled.list = exact;
                    }
                } else {
                    *scheduled = MutableString::default();
                    self.is_out_of_memory = true;
                    if !signal_store.aborted.swap(true, Ordering::Relaxed) {
                        http::HTTPThread::schedule_shutdown(self.async_http_id);
                    }
                }
            }
            if progress.result.has_more
                && progress.scheduled_response_buffer.list.len() >= BODY_HIGH_WATER_MARK
            {
                signal_store.pause_receive();
            }
        }

        if self.is_out_of_memory {
            if progress.result.has_more {
                return;
            }
            progress.result.fail = Some(bun_alloc::AllocError.into());
        }

        // `FetchDispatch` runs the update itself.
        let Some(ticket) = &self.http_ref().ticket else {
            return;
        };
        let Some(js_ref) = progress.js_ref.take() else {
            return;
        };
        let update = Task::new::<FetchTasklet>(js_ref);
        // SAFETY: `js_ref` is `Some` only while the node is not queued.
        let update = unsafe { ConcurrentTask::in_place(node.get(), update) };
        // After the unlock: the post wakes the JS thread, whose first step is to take this lock.
        drop(lock);
        ticket.post(update);
    }
}

pub(crate) fn on_resolve_request_stream(
    _: &mut JsScope<'_>,
    _: JsLocal<'_>,
    context: *mut FetchTasklet,
) {
    // SAFETY: the tasklet that `start_request_stream` passed, which this ref keeps alive.
    let this = unsafe { &*context };
    let _stream_ref = this.take_request_stream_ref();
    this.write_end_request(None);
}

pub(crate) fn on_reject_request_stream(
    _: &mut JsScope<'_>,
    err: JsLocal<'_>,
    context: *mut FetchTasklet,
) {
    // SAFETY: the tasklet that `start_request_stream` passed, which this ref keeps alive.
    let this = unsafe { &*context };
    let _stream_ref = this.take_request_stream_ref();
    this.write_end_request(Some(err.to_js()));
}

impl FetchTasklet {
    #[bun_uws::uws_callback(export = "Bun__FetchResponse_finalize", no_catch)]
    pub(crate) fn on_response_finalize(&self) {
        bun_output::scoped_log!(FetchTasklet, "onResponseFinalize");
        let Some(response) = self.native_response.get().as_deref() else {
            return;
        };
        let BodyValue::Locked(locked) = response.get_body_value() else {
            // The body arrived or failed; nothing is underway.
            return;
        };
        // What can outlive the Response and still take the body: its stream (whose own collection
        // is `on_body_stream_collected`), or a whole-body consumer (`.text()` and friends hold a
        // promise, `Bun.write` an `on_receive_value`).
        let outlived = self.response_stream.is_held()
            || locked.on_receive_value.is_some()
            || locked.promise.is_some();
        if !outlived {
            self.abandon_response_body();
        }
    }
}

pub(crate) struct FetchOptions {
    /// A token points into `headers.buf`.
    pub method: http::MethodRef,
    pub(crate) headers: Headers,
    pub(crate) body: HTTPRequestBody,
    /// For a `ReadableStream` body; `transfer_encoding` points into `headers.buf`.
    pub(crate) stream_framing: http::http_request_body::StreamFraming,
    pub(crate) disable_timeout: bool,
    /// Per-request idle-timeout override, from `fetch(url, { timeout: <ms> })`.
    pub(crate) idle_timeout_seconds: Option<core::ffi::c_uint>,
    pub(crate) phase_timeouts: Option<http::PhaseTimeouts>,
    pub(crate) timeout_error: Option<Box<TimeoutError>>,
    pub(crate) disable_keepalive: bool,
    pub(crate) disable_decompression: bool,
    pub(crate) max_redirects: Option<u8>,
    pub(crate) reject_unauthorized: bool,
    /// Length of the URL at the start of `url_proxy_buffer`.
    pub(crate) url_len: usize,
    pub(crate) verbose: http::HTTPVerboseLevel,
    pub(crate) redirect_type: FetchRedirect,
    pub(crate) proxy: ProxyPolicy,
    pub(crate) proxy_headers: Option<Headers>,
    pub(crate) url_proxy_buffer: Box<[u8]>,
    pub(crate) signal: Option<AbortSignalRef>,
    pub(crate) signal_of_route: Option<AbortSignalRef>,
    pub(crate) check_server_identity: StrongOptional,
    pub(crate) unix_socket_path: Box<[u8]>,
    pub(crate) ssl_config: Option<http::ssl_config::SharedPtr>,
    pub(crate) upgraded_connection: bool,
    pub(crate) forced_protocol: Option<http::Protocol>,
    pub(crate) compress: Option<http::compress_body::CompressOption>,
    pub(crate) pool: http::PoolOptions,
    pub(crate) bypass_pool: bool,
    pub(crate) fetch_session: Option<super::fetch_session::SessionHold>,
    /// The session has the callback, and holds it; `fetch_session` holds the session.
    pub(crate) session_check_server_identity: bool,
    pub(crate) dispatcher: Option<Dispatcher>,
}

/// Where a request's proxy comes from.
pub(crate) enum ProxyPolicy {
    /// `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY`.
    Env,
    /// `proxy: false`.
    Direct,
    /// The rest of `url_proxy_buffer`, for every hop `NO_PROXY` does not
    /// exempt when it is respected.
    Explicit { respect_no_proxy: bool },
}

pub(crate) struct FetchTaskletPromiseSettle {
    held: StrongOptional,
    promise: jsc::JSPromiseStrong,
    global_object: GlobalRef,
    success: bool,
    /// The context of the script that fetched.
    context: jsc::ContextId,
}

impl FetchTaskletPromiseSettle {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub(crate) fn run(self: Box<Self>) -> JsResult<()> {
        let prom = self.promise.get();
        let res = self.held.swap();
        res.ensure_still_alive();
        if self.success {
            prom.resolve(&self.global_object, res)
        } else {
            prom.reject_with_async_stack(&self.global_object, Ok(res))
        }
    }
}

impl bun_event_loop::BoxedTask for FetchTaskletPromiseSettle {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchTaskletPromiseSettle;
    /// Drop the held value and promise handle without settling.
    fn release_unrun(self: Box<Self>) {}
    /// The fetch() promise is settled for the script that fetched.
    fn context(&self) -> bun_event_loop::ContextId {
        self.context
    }
}
