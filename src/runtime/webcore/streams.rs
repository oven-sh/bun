use core::cell::Cell;
use core::mem::ManuallyDrop;
use core::ptr::NonNull;

use bun_ptr::{BackRef, CellExt as _, OptionCellExt as _, VecCellExt as _};

use crate::webcore::jsc::{
    self as jsc, ArrayBuffer, CommonAbortReason, CommonAbortReasonExt as _, JSGlobalObject,
    JSPromise, JSPromiseStrong, JSType, JSValue, JsResult, SysErrorJsc, VirtualMachine,
};
use bun_alloc::AllocError;
use bun_collections::ByteVecExt;
use bun_core::{FeatureFlags, strings};
use bun_removable_features::removable_body_behind_value;
use bun_sys::{self as sys, Error as SysError, Fd};
use bun_uws as uws;

use crate::generated_bindgen::sink::{
    ArrayBufferSinkStartOptions, SinkPath, js_ReadableSinkController as js,
};
use crate::webcore::blob::Any as AnyBlob;
use crate::webcore::blob::write_file::WriteFileWaitFromLockedValueTask;
use crate::webcore::body::{Value as BodyValue, ValueError, WriteFileThen};
use crate::webcore::sink::{AnyControlledSink, ReadableSinkController};
use crate::webcore::{AutoFlusher, ByteListPool};

// (`Log`: the name without it is the type's.)
bun_core::declare_scope!(HTTPServerWritableLog, visible);

/// `bun.ObjectPool(bun.Vec<u8>, ...)::Node` — pooled buffer node type used by
/// `HTTPServerWritable.pooled_buffer`.
type ByteListPoolNode = bun_collections::pool::Node<Vec<u8>>;

/// `Blob.SizeType` is `u64` (see `webcore::blob::SizeType`).
type BlobSizeType = crate::webcore::BlobSizeType;

/// Upper bound on a JS-supplied `highWaterMark` used as an initial capacity
/// hint. WHATWG permits `Infinity`; clamp here (monotonic, unlike the Zig
/// `@truncate(i51)` wrap) and reserve fallibly at the allocation site.
const MAX_HIGH_WATER_MARK: i64 = 256 * 1024 * 1024;

#[inline]
fn high_water_mark(value: f64, min: BlobSizeType) -> BlobSizeType {
    // `as i64` maps NaN→0 and saturates ±Infinity; clamp in i64 before the
    // unsigned cast so Infinity/negatives/out-of-range never reach the allocator.
    (min as i64).max(value as i64).min(MAX_HIGH_WATER_MARK) as BlobSizeType
}

// Compat: `webcore::SinkHandle` and Body refer to `streams::Result` / `streams::result::StreamError`.
pub(crate) use StreamResult as Result;
pub(crate) mod result {
    pub(crate) use super::StreamError;
}

// ──────────────────────────────────────────────────────────────────────────
// Start
// ──────────────────────────────────────────────────────────────────────────

/// Options payload for the `Start::FileSink` variant.
pub(crate) type FileSinkOptions = crate::webcore::file_sink::Options;

pub enum Start {
    Empty,
    Err(SysError),
    ChunkSize(BlobSizeType),
    ArrayBufferSink {
        chunk_size: BlobSizeType,
        as_uint8array: bool,
        stream: bool,
    },
    FileSink(FileSinkOptions),
    Ready,
    OwnedAndDone(Vec<u8>),
}

impl Start {
    pub fn to_js(self, global_this: &JSGlobalObject) -> JsResult<JSValue> {
        match self {
            Start::Empty | Start::Ready => Ok(JSValue::UNDEFINED),
            Start::ChunkSize(chunk) => Ok(JSValue::from(chunk)),
            Start::Err(err) => Err(err.throw(global_this)),
            Start::OwnedAndDone(list) => {
                ArrayBuffer::from_default_allocator(global_this, JSType::Uint8Array, list)
            }
            _ => Ok(JSValue::UNDEFINED),
        }
    }

    /// `start(options)` of an `ArrayBufferSink`.
    pub(crate) fn array_buffer_sink(options: &ArrayBufferSinkStartOptions) -> Start {
        if options.as_uint8_array.is_none()
            && options.stream.is_none()
            && options.high_water_mark.is_none()
        {
            return Start::Empty;
        }
        Start::ArrayBufferSink {
            chunk_size: options
                .high_water_mark
                .map_or(0, |value| high_water_mark(value, 0)),
            as_uint8array: options.as_uint8_array.unwrap_or(false),
            stream: options.stream.unwrap_or(false),
        }
    }

    /// `start({ path, fd })` of a `FileSink`.
    pub(crate) fn file_sink(
        path: &SinkPath<'_>,
        fd: Option<bun_jsc::bindgen::JsLocal<'_>>,
    ) -> Start {
        use bun_sys_jsc::FdJsc as _;
        let error = |errno: sys::SystemErrno| {
            Start::Err(SysError {
                errno: errno as _,
                syscall: sys::Tag::write,
                ..Default::default()
            })
        };
        let input_path = match (path, fd) {
            (SinkPath::Path(path), _) => {
                crate::webcore::PathOrFileDescriptor::Path(path.clone().into_utf8())
            }
            (SinkPath::Other(_), _) => return error(sys::SystemErrno::EINVAL),
            (SinkPath::Missing, None) => crate::webcore::PathOrFileDescriptor::Fd(Fd::INVALID),
            (SinkPath::Missing, Some(fd)) => match Fd::from_js(fd.to_js()) {
                Some(fd) => crate::webcore::PathOrFileDescriptor::Fd(fd),
                None => return error(sys::SystemErrno::EBADF),
            },
        };
        Start::FileSink(FileSinkOptions {
            input_path,
            ..Default::default()
        })
    }

    /// `start({ highWaterMark })` of every other sink.
    pub(crate) fn chunk_size(value: Option<f64>) -> Start {
        value.map_or(Start::Empty, |value| {
            Start::ChunkSize(high_water_mark(value, 256))
        })
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Result
// ──────────────────────────────────────────────────────────────────────────

pub enum StreamResult<'a> {
    Pending(&'a Pending),
    Err(StreamError),
    Done,
    Owned(Vec<u8>),
    OwnedAndDone(Vec<u8>),
    TemporaryAndDone(&'a [u8]),
    Temporary(&'a [u8]),
    IntoArray(IntoArray),
    IntoArrayAndDone(IntoArray),
}

/// One sink chunk in its source encoding, so whoever buffers it transcodes straight into its own buffer.
#[derive(Clone, Copy)]
pub(crate) enum EncodedChunk<'a> {
    Bytes(&'a [u8]),
    Latin1(&'a [u8]),
    Utf16(&'a [u16]),
}

impl<'a> EncodedChunk<'a> {
    #[inline]
    pub(crate) fn utf8_len(&self) -> usize {
        match *self {
            Self::Bytes(b) => b.len(),
            Self::Latin1(b) => bun_simdutf_sys::simdutf::length::utf8::from::latin1(b),
            Self::Utf16(u) => {
                bun_simdutf_sys::simdutf::length::utf8::from::utf16::le_with_replacement(u)
            }
        }
    }

    #[inline]
    pub(crate) fn append_utf8_into(&self, out: &mut Vec<u8>) {
        match *self {
            Self::Bytes(b) => out.extend_from_slice(b),
            Self::Latin1(b) => {
                let _ = out.write_latin1(b);
            }
            Self::Utf16(u) => {
                let _ = out.write_utf16(u);
            }
        }
    }
}

pub enum StreamError {
    Error(SysError),
    AbortReason(CommonAbortReason),
    JSValue(jsc::strong::Optional),
}

impl StreamError {
    pub fn to_js(&self, global_object: &JSGlobalObject) -> JSValue {
        match self {
            StreamError::Error(err) => err.to_js(global_object),
            StreamError::JSValue(v) => v.get().unwrap_or(JSValue::UNDEFINED),
            StreamError::AbortReason(reason) => reason.to_js(global_object),
        }
    }
}

impl StreamResult<'_> {
    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            StreamResult::Owned(owned) | StreamResult::OwnedAndDone(owned) => owned,
            StreamResult::Temporary(bytes) | StreamResult::TemporaryAndDone(bytes) => bytes,
            _ => b"",
        }
    }
}

// ─── Result.Writable ─────────────────────────────────────────────────────

pub enum Writable<'a> {
    Pending(&'a WritablePending),
    Err(SysError),
    Done,
    Owned(BlobSizeType),
    /// The bytes were accepted, but the transport is now backed up. `to_js()`
    /// reports `-(len + 1)` so the JS write loop can detect backpressure
    /// without conflating it with `Pending` (FileSink on Windows returns a
    /// Promise on every write — `Promise < 0` is false, so `readStreamIntoSink`
    /// keeps its main-branch behavior for non-HTTP sinks). The drain itself is
    /// awaited via `flush(true)` → `pending_flush`.
    Backpressure(BlobSizeType),
    OwnedAndDone(BlobSizeType),
    Temporary(BlobSizeType),
}

/// The pending write of a sink, if any, and the result that settles its promise.
#[derive(Default)]
pub struct WritablePending {
    write: Cell<Option<PendingWrite>>,
    /// `None` resolves with `false`.
    result: Cell<Option<bun_sys::Result<BlobSizeType>>>,
    pub(crate) consumed: Cell<BlobSizeType>,
}

struct PendingWrite {
    promise: JSPromiseStrong,
    // JSC_BORROW: process-lifetime VM global; safe `Deref` via `BackRef`.
    global: BackRef<JSGlobalObject>,
    /// The context whose script is writing (as `PendingRead`).
    context: bun_jsc::ContextId,
}

impl WritablePending {
    pub(crate) fn is_pending(&self) -> bool {
        self.write.is_some()
    }

    pub(crate) fn promise(&self, cx: &bun_jsc::JsThread<'_>) -> JSValue {
        self.write.with_taken(|write| {
            let write = write.get_or_insert_with(|| PendingWrite {
                promise: JSPromiseStrong::init(cx.global()),
                global: BackRef::new(cx.global()),
                context: cx.context().id(),
            });
            write.promise.value()
        })
    }

    pub(crate) fn set_result(&self, result: bun_sys::Result<BlobSizeType>) {
        self.result.set(Some(result));
    }

    /// Resolves the pending write with `false`.
    pub(crate) fn end(&self) {
        self.result.set(None);
        self.run();
    }

    /// Drops the promise without settling it.
    pub(crate) fn discard(&self) {
        self.write.set(None);
    }

    /// Settle the pending write (see [`PendingRead::run`] for what happens to an
    /// exception the settle leaves).
    pub(crate) fn run(&self) {
        let Some(mut write) = self.write.take() else {
            return;
        };
        // `consumed` belongs to the operation being settled here; the next one
        // starts from zero.
        self.consumed.set(0);

        let global = &*write.global;
        // Settled from the sink's own completion, not from a queued task: for the script that is writing.
        let _entered = global.bun_vm().enter_context(write.context);
        let promise = write.promise.swap();
        crate::dispatch::fold(match self.result.take() {
            Some(Ok(written)) => promise.resolve(global, JSValue::from(written)),
            Some(Err(err)) => promise.reject_with_async_stack(global, Ok(err.to_js(global))),
            None => promise.resolve(global, JSValue::FALSE),
        });
    }
}

impl Writable<'_> {
    /// Maps `Pending` to `Owned(0)` for a native source, which only waits on `Backpressure`.
    pub(crate) fn without_promise(self) -> Writable<'static> {
        match self {
            Writable::Pending(_) => Writable::Owned(0),
            Writable::Err(err) => Writable::Err(err),
            Writable::Done => Writable::Done,
            Writable::Owned(len) => Writable::Owned(len),
            Writable::Backpressure(len) => Writable::Backpressure(len),
            Writable::OwnedAndDone(len) => Writable::OwnedAndDone(len),
            Writable::Temporary(len) => Writable::Temporary(len),
        }
    }

    pub fn to_js(self, cx: &bun_jsc::JsThread<'_>) -> JSValue {
        match self {
            Writable::Err(err) => {
                JSPromise::rejected_promise(cx.global(), err.to_js(cx.global())).to_js()
            }
            Writable::Owned(len) => JSValue::from(len),
            // Negative sentinel; the writer awaits the drain via `flush(true)`.
            Writable::Backpressure(len) => JSValue::js_number(-((len as f64) + 1.0)),
            Writable::OwnedAndDone(len) => JSValue::from(len),
            Writable::Temporary(len) => JSValue::from(len),
            // false == controller.close()
            // undefined == noop, but we probably won't send it
            Writable::Done => JSValue::TRUE,
            Writable::Pending(pending) => pending.promise(cx),
        }
    }
}

// ─── Result.IntoArray ────────────────────────────────────────────────────

#[derive(Copy, Clone)]
pub struct IntoArray {
    pub value: JSValue,
    pub(crate) len: BlobSizeType,
}

// ─── Result.Pending ──────────────────────────────────────────────────────

/// The read that waits for its source, if there is one.
#[derive(Default)]
pub struct Pending(Cell<Option<PendingRead>>);

pub(crate) struct PendingRead {
    promise: JSPromiseStrong,
    // JSC_BORROW: process-lifetime VM global; safe `Deref` via `BackRef`.
    global_this: BackRef<JSGlobalObject>,
    /// The context whose script is reading (it asked for this promise).
    context: bun_jsc::ContextId,
}

impl Pending {
    pub(crate) fn is_pending(&self) -> bool {
        self.0.is_some()
    }

    fn promise(&self, cx: &bun_jsc::JsThread<'_>) -> JSValue {
        let promise = JSPromiseStrong::init(cx.global());
        let value = promise.value();
        self.0.set(Some(PendingRead {
            promise,
            global_this: BackRef::new(cx.global()),
            context: cx.context().id(),
        }));
        value
    }

    pub(crate) fn run(&self, result: StreamResult<'_>) {
        if let Some(read) = self.0.take() {
            read.run(result);
        }
    }

    pub(crate) fn close_on_next_tick(&self) {
        if let Some(read) = self.0.take() {
            VirtualMachine::get()
                .event_loop()
                .enqueue_task(bun_event_loop::Task::from_boxed(Box::new(read)));
        }
    }
}

impl bun_event_loop::BoxedTask for PendingRead {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::StreamPending;
    /// Nobody awaits the read any more.
    fn release_unrun(self: Box<Self>) {}
    /// `PendingRead::run` checks the context whose script is reading: most sources call it from their
    /// own completion, not through this task.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

// ──────────────────────────────────────────────────────────────────────────
// JSC-integration: Pending::run, StreamResult::to_js/fulfill_promise, SourceHandle,
// HTTPServerWritable<*> impl, BufferAction, ReadResult.
// ──────────────────────────────────────────────────────────────────────────

impl PendingRead {
    /// Settle the parked read. This is the stream settle primitive, reached
    /// from native frames of every kind (sink ABI methods, uWS response
    /// callbacks, pipe I/O, tasks): the promise is settled with a value built
    /// here — never a user thenable; a value that cannot be built becomes the
    /// rejection — so what settling itself can leave pending is the VM's
    /// termination (or the settle throwing), and it is folded here
    /// (`dispatch::fold`) rather than handed to callers that have nowhere to
    /// put it. The pending itself is consumed either way.
    pub(crate) fn run(self, result: StreamResult<'_>) {
        // Settled for the script that is reading (for nobody, once its context stopped).
        let entered = self.global_this.bun_vm().enter_context(self.context);
        let cx = self.global_this.js_thread(entered.context());
        result.fulfill_promise(self.promise, &cx);
    }
}

impl StreamResult<'_> {
    pub(crate) fn is_done(&self) -> bool {
        matches!(
            self,
            StreamResult::OwnedAndDone(_)
                | StreamResult::TemporaryAndDone(_)
                | StreamResult::IntoArrayAndDone(_)
                | StreamResult::Done
                | StreamResult::Err(_)
        )
    }

    /// Terminal: see [`PendingRead::run`].
    fn fulfill_promise(self, mut promise: JSPromiseStrong, cx: &bun_jsc::JsThread<'_>) {
        let vm = cx.vm();

        // A completion for a VM that no longer runs script settles nothing.
        if !vm.script_allowed() {
            return;
        }

        let _exit = vm.enter_event_loop_scope();

        let settled = match self {
            StreamResult::Err(err) => {
                let value = err.to_js(cx.global());
                value.ensure_still_alive();
                drop(err);
                promise.reject_with_async_stack(cx.global(), Ok(value))
            }
            StreamResult::Done => promise.resolve(cx.global(), JSValue::FALSE),
            result => match result.to_js(cx) {
                Ok(value) => {
                    value.ensure_still_alive();
                    promise.resolve(cx.global(), value)
                }
                Err(err) => promise.reject(cx.global(), Err(err)),
            },
        };
        crate::dispatch::fold(settled);
    }

    pub fn to_js(self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        match self {
            StreamResult::Owned(list) | StreamResult::OwnedAndDone(list) => {
                ArrayBuffer::from_default_allocator(cx.global(), JSType::Uint8Array, list)
            }
            StreamResult::Temporary(temp) | StreamResult::TemporaryAndDone(temp) => {
                // Allocate an uninitialized Uint8Array and
                // memcpy the temporary chunk into it — avoids the extra zeroing that
                // `ArrayBuffer::create` would do.
                let array = JSValue::create_uninitialized_uint8_array(cx.global(), temp.len())?;
                let mut buf = array
                    .as_array_buffer(cx.global())
                    .expect("freshly created Uint8Array has a backing buffer");
                buf.slice_mut()[..temp.len()].copy_from_slice(temp);
                Ok(array)
            }
            StreamResult::IntoArray(array) => Ok(JSValue::from(array.len)),
            StreamResult::IntoArrayAndDone(array) => Ok(JSValue::from(array.len)),
            StreamResult::Pending(pending) => Ok(pending.promise(cx)),
            StreamResult::Err(err) => {
                let js_err = err.to_js(cx.global());
                js_err.ensure_still_alive();
                Ok(JSPromise::rejected_promise(cx.global(), js_err).to_js())
            }
            // false == controller.close()
            // undefined == noop, but we probably won't send it
            StreamResult::Done => Ok(JSValue::FALSE),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// SourceHandle
// ──────────────────────────────────────────────────────────────────────────

/// The one GC root a native sink keeps while a stream is piped into it: its controller cell, which holds the stream, the done-promise and the failure value.
#[derive(Default)]
pub(crate) struct PipeCell(::bun_jsc::strong::Optional);

impl PipeCell {
    pub(crate) fn set(
        &self,
        cell: JSValue,
        stream: JSValue,
        done: JSValue,
        global: &JSGlobalObject,
    ) {
        js::set_pipe(cell, stream, done);
        self.0.set(global, cell);
    }

    pub(crate) fn take(&self) -> PipeCell {
        PipeCell(self.0.take())
    }

    pub(crate) fn cell(&self) -> Option<JSValue> {
        self.0.get()
    }

    /// The pipe is over: a controller the user still holds must not keep the stream or the promise alive.
    pub(crate) fn clear_slots(&self) {
        if let Some(cell) = self.0.get() {
            js::set_pipe(cell, JSValue::UNDEFINED, JSValue::UNDEFINED);
        }
    }

    pub(crate) fn has_stream(&self) -> bool {
        self.stream().is_some()
    }

    pub(crate) fn stream(&self) -> Option<crate::webcore::ReadableStream> {
        let stream = js::pipe_stream(self.0.get()?);
        if stream.is_empty() {
            return None;
        }
        crate::webcore::ReadableStream::from_js_direct(stream)
    }

    pub(crate) fn take_stream(&self) -> Option<crate::webcore::ReadableStream> {
        let stream = self.stream();
        if let Some(cell) = self.0.get() {
            js::clear_pipe_stream(cell);
        }
        stream
    }

    /// Root `cell` with nothing on it yet.
    pub(crate) fn root(cell: JSValue, global: &JSGlobalObject) -> PipeCell {
        PipeCell(::bun_jsc::strong::Optional::create(cell, global))
    }

    pub(crate) fn has_done(&self) -> bool {
        self.done().is_some()
    }

    /// The promise the sink's owner or source awaits, until it is taken to be settled.
    pub(crate) fn done(&self) -> Option<JSValue> {
        js::pipe_done(self.0.get()?)
            .as_promise()
            .map(JSPromise::to_js)
    }

    pub(crate) fn set_done(&self, done: JSValue) {
        debug_assert!(self.0.has(), "no controller cell to hold the promise");
        if let Some(cell) = self.0.get() {
            js::set_pipe_done(cell, done);
        }
    }

    /// Empty if there is none.
    pub(crate) fn take_done(&self) -> JSValue {
        self.0.get().map(js::take_pipe_done).unwrap_or_default()
    }

    pub(crate) fn set_error(&self, error: JSValue) {
        if let Some(cell) = self.0.get() {
            js::set_fail_reason(cell, error);
        }
    }

    pub(crate) fn error(&self) -> Option<JSValue> {
        js::fail_reason_get_cached(self.0.get()?)
    }
}

/// Static-dispatch signal set for a [`SourceHandle`] pointee. The match arms
/// dispatch via [`BackRef`] deref and call these; defaults are no-ops so
/// implementors override only the signals they actually handle.
trait UpstreamSource {
    #[inline]
    fn on_ready(&self) {}
    #[inline]
    fn on_close(&self, _err: Option<SysError>) {}
    #[inline]
    fn on_start(&self) {}
}

impl UpstreamSource for crate::api::bun::subprocess::Subprocess {
    #[inline]
    fn on_close(&self, err: Option<SysError>) {
        crate::api::bun::subprocess::Writable::on_close(self, err);
    }
}

impl UpstreamSource for crate::webcore::fetch::fetch_tasklet::FetchTasklet {
    #[inline]
    fn on_ready(&self) {
        self.on_stream_drained();
    }
    #[inline]
    fn on_start(&self) {
        self.on_consumer_attached();
    }
}

impl UpstreamSource for crate::api::html_rewriter::RewriterPipe {
    #[inline]
    fn on_ready(&self) {
        self.resume();
    }
    #[inline]
    fn on_close(&self, err: Option<SysError>) {
        self.cancel_from_output(err);
    }
}

/// Tagged handle a sink holds to its upstream source — a closed set of
/// variants so native source↔sink pairs can pump without a JS round-trip.
#[derive(Copy, Clone, Default)]
pub enum SourceHandle {
    /// No source attached.
    #[default]
    None,
    /// The C++ controller cell of a JS-stream pump (`ReadableSinkController::assign_to_stream`).
    JSController(JSValue),
    ByteStream(BackRef<crate::webcore::byte_stream::Source>),
    FileReader(BackRef<crate::webcore::file_reader::Source>),
    Subprocess(BackRef<crate::api::bun::subprocess::Subprocess>),
    FetchResponseBody(BackRef<crate::webcore::fetch::fetch_tasklet::FetchTasklet>),
    ServerRequestBody(crate::server::AnyRequestContext),
    S3DownloadBody(BackRef<crate::webcore::s3::client::S3HttpDownloadStreamingTask>),
    HTMLRewriter(BackRef<crate::api::html_rewriter::RewriterPipe>),
    /// `bun:internal-for-testing` only: `ready()` re-enters the stream's
    /// `on_cancel`, making consumed-during-`signal_drained` re-entrancy
    /// deterministic for tests.
    TestingCancelOnDrain(BackRef<crate::webcore::byte_stream::Source>),
}

impl SourceHandle {
    /// Of the file that is still read for this source, if there is one.
    pub(crate) fn stat_file(self) -> Option<sys::Stat> {
        match self.origin() {
            SourceHandle::FileReader(reader) => reader.stat_file(),
            _ => None,
        }
    }

    pub(crate) fn is_fed_by_another_thread(self) -> bool {
        bun_core::js_threads::enabled()
            && matches!(self.origin(), SourceHandle::JSController(it) if it.belongs_to_another_thread())
    }

    /// Past those that only pass bytes on.
    fn origin(self) -> Self {
        let mut source = self;
        loop {
            source = match source {
                SourceHandle::ByteStream(bytes) => bytes.producer.get(),
                SourceHandle::HTMLRewriter(pipe) => {
                    removable_body_behind_value!(HtmlRewriter, { pipe.input_source() })
                }
                _ => return source,
            };
        }
    }

    /// Disconnect the upstream source: JSController → detach; ByteStream → clear its SinkHandle.
    pub(crate) fn detach(self, global: &JSGlobalObject) {
        match self {
            SourceHandle::JSController(value) => {
                crate::dispatch::fold(ReadableSinkController::detach(value, global));
            }
            SourceHandle::ByteStream(bs) => bs.unpipe_without_deref(),
            SourceHandle::FileReader(fr) => fr.unpipe_without_deref(),
            _ => {}
        }
    }

    pub fn close(self, err: Option<SysError>) {
        match self {
            SourceHandle::None => {}
            SourceHandle::JSController(cpp) => {
                let global = VirtualMachine::get().global();
                // A frame above is unwinding with its exception: not ours to run
                // over. Otherwise the controller's close is settled here like a
                // parked promise (`Pending::run`).
                if global.has_exception() {
                    return;
                }
                // The reason reaches the piped ReadableStream's cancel().
                let reason = match &err {
                    Some(err) => err.to_js(global),
                    None => JSValue::UNDEFINED,
                };
                Self::close_js_controller(global, cpp, reason);
            }
            SourceHandle::ByteStream(p) => p.cancel_from_sink(err),
            SourceHandle::FileReader(p) => {
                p.unpipe_without_deref();
                p.on_cancel();
            }
            SourceHandle::Subprocess(p) => {
                bun_removable_features::removable_body!(Spawn, Abort, { p.on_close(err) })
            }
            SourceHandle::FetchResponseBody(p) => {
                bun_removable_features::removable_body!(HttpClient, Abort, {
                    p.on_stream_cancelled()
                })
            }
            SourceHandle::S3DownloadBody(p) => {
                bun_removable_features::removable_body!(S3Client, Abort, {
                    p.on_stream_cancelled()
                })
            }
            SourceHandle::ServerRequestBody(_) => {}
            SourceHandle::HTMLRewriter(p) => {
                bun_removable_features::removable_body!(HtmlRewriter, Abort, { p.on_close(err) })
            }
            SourceHandle::TestingCancelOnDrain(_) => {}
        }
    }

    /// [`close`](Self::close), with `reason` as the piped JS stream's cancel() argument.
    pub fn abort(self, reason: CommonAbortReason) {
        match self {
            SourceHandle::JSController(_) => {
                let global = VirtualMachine::get().global();
                if global.has_exception() {
                    return;
                }
                self.cancel(reason.to_js(global));
            }
            _ => self.close(None),
        }
    }

    /// [`close`](Self::close), with an arbitrary JS `reason` for the piped JS stream's cancel().
    pub fn cancel(self, reason: JSValue) {
        match self {
            SourceHandle::JSController(cpp) => {
                let global = VirtualMachine::get().global();
                if global.has_exception() {
                    return;
                }
                Self::close_js_controller(global, cpp, reason);
            }
            _ => self.close(None),
        }
    }

    /// A rewrite whose input is over: it holds no upstream, and its end makes a used body readable again.
    pub(crate) fn has_all_input(&self) -> bool {
        match *self {
            SourceHandle::HTMLRewriter(p) => {
                removable_body_behind_value!(HtmlRewriter, { p.has_all_input() })
            }
            _ => false,
        }
    }

    /// Whether this is a file that is read, maybe by other rewrites.
    pub(crate) fn is_file(self) -> bool {
        let mut source = self;
        loop {
            source = match source {
                SourceHandle::FileReader(_) => return true,
                SourceHandle::ByteStream(bytes) => bytes.producer.get(),
                SourceHandle::HTMLRewriter(pipe) => {
                    return removable_body_behind_value!(HtmlRewriter, { pipe.input_is_file() });
                }
                _ => return false,
            };
        }
    }

    /// This rewrite, or one whose output it reads, has read all of a file: only a handler is waited for. The file was no larger than one
    /// read, or it would be read on only after the handler.
    pub(crate) fn waits_for_handler_only(self) -> bool {
        let mut source = self;
        loop {
            source = match source {
                _ if source.has_all_input() => return source.is_file(),
                SourceHandle::ByteStream(bytes) => bytes.producer.get(),
                SourceHandle::HTMLRewriter(pipe) => {
                    removable_body_behind_value!(HtmlRewriter, { pipe.input_source() })
                }
                _ => return false,
            };
        }
    }

    fn close_js_controller(global: &JSGlobalObject, cpp: JSValue, reason: JSValue) {
        crate::dispatch::fold(ReadableSinkController::on_close(cpp, global, reason));
    }

    pub fn ready(self, _amount: Option<BlobSizeType>, _offset: Option<BlobSizeType>) {
        match self {
            SourceHandle::None => {}
            SourceHandle::JSController(cpp) => {
                let global = VirtualMachine::get().global();
                if global.has_exception() {
                    return;
                }
                debug_assert!(!cpp.belongs_to_another_thread());
                crate::dispatch::fold(js::on_ready(cpp, global));
            }
            SourceHandle::ByteStream(p) => p.resume(),
            SourceHandle::FileReader(p) => p.pull_into_sink(),
            SourceHandle::FetchResponseBody(p) => {
                removable_body_behind_value!(HttpClient, { p.on_ready() })
            }
            SourceHandle::ServerRequestBody(any) => {
                removable_body_behind_value!(Serve, { any.on_request_body_stream_drained() })
            }
            SourceHandle::HTMLRewriter(p) => {
                removable_body_behind_value!(HtmlRewriter, { p.on_ready() })
            }
            SourceHandle::S3DownloadBody(p) => {
                removable_body_behind_value!(S3Client, { p.on_stream_drained() })
            }
            SourceHandle::TestingCancelOnDrain(p) => {
                p.on_cancel();
            }
            // Remaining variants leave `on_ready` at the trait default (no-op).
            SourceHandle::Subprocess(_) => {}
        }
    }

    /// The source's JS wrapper was collected while this producer still held the
    /// source: nothing can read what it delivers from now on. Called from a GC
    /// sweep: arms must not run JS.
    pub fn consumer_collected(self) {
        match self {
            SourceHandle::FetchResponseBody(p) => p.on_body_stream_collected(),
            SourceHandle::S3DownloadBody(p) => p.on_stream_collected(),
            SourceHandle::None
            | SourceHandle::JSController(_)
            | SourceHandle::ServerRequestBody(_)
            | SourceHandle::ByteStream(_)
            | SourceHandle::FileReader(_)
            | SourceHandle::Subprocess(_)
            | SourceHandle::HTMLRewriter(_)
            | SourceHandle::TestingCancelOnDrain(_) => {}
        }
    }

    pub(crate) fn reader_lock_changed(self) {
        if let SourceHandle::FetchResponseBody(p) = self {
            p.sync_body_unread();
        }
    }

    pub fn start(self) {
        match self {
            SourceHandle::FetchResponseBody(p) => p.on_start(),
            SourceHandle::S3DownloadBody(p) => p.on_consumer_attached(),
            // Remaining variants leave `on_start` at the trait default (no-op).
            SourceHandle::None
            | SourceHandle::JSController(_)
            | SourceHandle::ServerRequestBody(_)
            | SourceHandle::ByteStream(_)
            | SourceHandle::FileReader(_)
            | SourceHandle::Subprocess(_)
            | SourceHandle::HTMLRewriter(_)
            | SourceHandle::TestingCancelOnDrain(_) => {}
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// HTTPServerWritable
// ──────────────────────────────────────────────────────────────────────────

/// `Done` and `Aborted` are both "done" (no further sends); `Aborted`
/// additionally records that the peer went away. `start()` (reachable again
/// through a `type: "direct"` stream's controller) moves `Done` back to
/// `Writing`; it bails out first on `Aborted`, which nothing leaves.
#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum HTTPServerWritableState {
    Writing,
    Done,
    Aborted,
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum ResponseEnd {
    NotRequested,
    Requested,
    Ended,
}

/// `SSL` only selects which JS sink class (`HTTPResponseSink` /
/// `HTTPSResponseSink`) wraps this; the response itself is dispatched at
/// runtime through `uws::AnyResponse`, so one instantiation serves HTTP/1.1,
/// HTTP/2 and HTTP/3 alike.
pub(crate) struct HTTPServerWritable<const SSL: bool> {
    pub(crate) res: uws::ResponseCell,
    pub(crate) buffer: Cell<Vec<u8>>,
    /// `finalize` or `Drop` returns it to `ByteListPool`.
    pooled_buffer: ManuallyDrop<Cell<Option<Box<ByteListPoolNode>>>>,
    offset: Cell<BlobSizeType>,

    pub(crate) wrote: Cell<BlobSizeType>,

    // allocator field dropped — global mimalloc per §Allocators
    state: Cell<HTTPServerWritableState>,
    pub(crate) source: Cell<SourceHandle>,
    /// The controller cell, rooted for the sink's life; it holds the `flush(true)` / `end()` promise ([`Self::pending_flush`]).
    pub(crate) pipe: PipeCell,
    /// Backpressure promise returned from `write()` to a JS controller (direct
    /// stream `pull` or `readStreamIntoSink`). Resolved on drain via
    /// `flush_promise()` → `pending.run()`.
    pub(crate) pending: WritablePending,
    wrote_at_start_of_flush: Cell<BlobSizeType>,
    // JSC_BORROW: process-lifetime VM global. Safe `Deref` via `BackRef`.
    pub(crate) global_this: Cell<BackRef<JSGlobalObject>>,
    high_water_mark: Cell<BlobSizeType>,

    pub(crate) has_backpressure: Cell<bool>,
    /// `write()` returned `Backpressure` to the upstream source (so it is
    /// parked on the sink). `on_writable` fires `source.ready()` only when
    /// this is set; a drain that merely follows `flush()`/auto-flush must not
    /// re-invoke a direct-stream `pull`. Same pattern as
    /// `FileSink::source_pending_pull`.
    source_pending_pull: Cell<bool>,
    end_len: Cell<usize>,
    /// `Ended`: this sink fully ended the uWS response (`res.end()` / a completed
    /// `res.try_end()`). On HTTP/1 that drops `onAborted`, so the owning
    /// `RequestContext` is never told the peer went away and must not
    /// dereference `resp` again: uSockets may have freed or recycled the
    /// socket by the time the stream reaction runs. `handle_resolve_stream` /
    /// `handle_reject_stream` read this instead of the response state, and
    /// act on it only for HTTP/1. An H2/H3 `resp` is still alive there, and
    /// `on_abort` ends those requests when the transport frees the stream.
    pub(crate) response_end: Cell<ResponseEnd>,

    pub(crate) auto_flusher: AutoFlusher,
}

impl<const SSL: bool> Drop for HTTPServerWritable<SSL> {
    fn drop(&mut self) {
        bun_core::scoped_log!(HTTPServerWritableLog, "drop()");
        // A `write()` that is still parked: not every teardown goes through `flush_promise`.
        self.pending.end();
        // Still checked out if `finalize` has not run (`assign_to_stream` failed).
        self.release_pooled_buffer();
        self.unregister_auto_flusher();
    }
}

impl<const SSL: bool> HTTPServerWritable<SSL> {
    pub(crate) fn new(res: uws::StoredResponse, global_this: &JSGlobalObject) -> Self {
        Self {
            res: uws::ResponseCell::new(res),
            buffer: Cell::default(),
            pooled_buffer: ManuallyDrop::default(),
            offset: Cell::new(0),
            wrote: Cell::new(0),
            state: Cell::new(HTTPServerWritableState::Writing),
            source: Cell::default(),
            pipe: PipeCell::default(),
            pending: WritablePending::default(),
            wrote_at_start_of_flush: Cell::new(0),
            global_this: Cell::new(BackRef::new(global_this)),
            high_water_mark: Cell::new(2048),
            has_backpressure: Cell::new(false),
            source_pending_pull: Cell::new(false),
            end_len: Cell::new(0),
            response_end: Cell::new(ResponseEnd::NotRequested),
            auto_flusher: AutoFlusher::default(),
        }
    }

    /// Don't include @sizeOf(This) because it's already included in the memoryCost of the sink
    pub(crate) fn memory_cost(&self) -> usize {
        // TODO: include Socket send buffer size. We can't here because we
        // don't track if it's still accessible.
        // Since this is a JSSink, the NewJSSink function does @sizeOf(JSSink) which includes @sizeOf(ArrayBufferSink).
        self.buffer.capacity() as usize
    }

    pub(crate) const NAME: &'static str = if SSL {
        "HTTPSResponseSink"
    } else {
        "HTTPResponseSink"
    };
    // associated const with const-generic if — requires `#![feature(generic_const_exprs)]` or a trait-based dispatch.
}

impl<const SSL: bool> HTTPServerWritable<SSL> {
    fn handle_wrote(&self, amount1: usize) {
        let amount = amount1 as BlobSizeType;
        self.offset.update(|offset| offset + amount);
        self.wrote.update(|wrote| wrote + amount);

        if self.offset.get() >= self.buffer.len() as BlobSizeType {
            self.offset.set(0);
            self.buffer.clear();
        }
        bun_core::scoped_log!(
            HTTPServerWritableLog,
            "handleWrote: {} offset: {}, {}",
            amount1,
            self.offset.get(),
            self.buffer.len()
        );
    }

    pub(crate) fn is_done(&self) -> bool {
        self.state.get() != HTTPServerWritableState::Writing
    }

    pub(crate) fn is_aborted(&self) -> bool {
        self.state.get() == HTTPServerWritableState::Aborted
    }

    /// `Aborted` is already done and stays `Aborted`; callers still read
    /// `is_aborted()` afterwards.
    pub(crate) fn set_done(&self) {
        if self.state.get() == HTTPServerWritableState::Writing {
            self.state.set(HTTPServerWritableState::Done);
        }
    }

    fn has_backpressure(&self) -> bool {
        self.has_backpressure.get()
    }

    fn has_backpressure_and_is_try_end(&self) -> bool {
        self.has_backpressure.get() && self.end_len.get() > 0
    }

    fn requested_end(&self) -> bool {
        self.response_end.get() != ResponseEnd::NotRequested
    }

    /// uWS `end()`/`try_end()` just completed; the response is still live here, so release the request-body pause too.
    fn mark_response_ended(&self) {
        self.has_backpressure.set(false);
        self.response_end.set(ResponseEnd::Ended);
        if let Some(res) = self.res.get() {
            res.resume();
        }
    }

    /// `len` bytes were accepted by `send`/`send_readable`. When uWS reports
    /// the socket is now backed up, return a pending Promise for JS-controller
    /// sources (direct-stream `pull` can `await controller.write()`; the
    /// `readStreamIntoSink` pump treats a pending promise the same as the
    /// negative sentinel). Native ByteStream/FileReader pumps match on
    /// `Backpressure` directly, so keep that variant for them. `on_writable`
    /// drains via `flush_promise()` → `pending.run()` and `source.ready()`.
    #[inline]
    fn writable_result(&self, len: BlobSizeType) -> Writable<'_> {
        if self.has_backpressure.get() && !self.is_done() && !self.requested_end() {
            self.source_pending_pull.set(true);
            if matches!(
                self.source.get(),
                SourceHandle::ByteStream(_) | SourceHandle::FileReader(_)
            ) {
                return Writable::Backpressure(len);
            }
            self.pending.set_result(Ok(len));
            return Writable::Pending(&self.pending);
        }
        Writable::Owned(len)
    }

    /// Returns the count for `handle_wrote`, including the `already_sent` bytes of an earlier partial `try_end`.
    fn write_or_end(&self, buf: &[u8], already_sent: usize) -> Option<usize> {
        debug_assert!(!self.is_done());

        let Some(res) = self.res.get() else {
            bun_core::scoped_log!(
                HTTPServerWritableLog,
                "send: {} bytes (backpressure: {})",
                buf.len(),
                self.has_backpressure.get()
            );
            return None;
        };

        // Over HTTP/1 the head can be out before the first byte of the body, and `try_end` continues either framing.
        if self.requested_end()
            && (matches!(res, uws::AnyResponse::SSL(_) | uws::AnyResponse::TCP(_))
                || !res.state().is_http_write_called())
        {
            let success = res.try_end(buf, self.end_len.get(), false);
            if success {
                self.mark_response_ended();
            } else if self.res.get().is_some() {
                self.has_backpressure.set(true);
            }
            bun_core::scoped_log!(
                HTTPServerWritableLog,
                "send: {} bytes (backpressure: {})",
                buf.len(),
                self.has_backpressure.get()
            );
            return success.then(|| self.end_len.get());
        }
        // clean this so we know when its relevant or not
        self.end_len.set(0);
        // uWS has no tryWrite(): write() always accepts the buffer (queuing the
        // unsent tail internally) and reports whether the socket is now backed
        // up. Track that so the JS writer can pause; the owning RequestContext
        // holds the on_writable registration and forwards the drain to
        // `on_writable()` below.
        if self.requested_end() {
            res.end(buf, false);
            self.mark_response_ended();
        } else {
            let backed_up = matches!(res.write(buf), uws::WriteResult::Backpressure(_));
            self.has_backpressure.set(backed_up);
        }
        bun_core::scoped_log!(
            HTTPServerWritableLog,
            "send: {} bytes (backpressure: {})",
            buf.len(),
            self.has_backpressure.get()
        );
        Some(already_sent + buf.len())
    }

    fn send(&self, buf: &[u8]) -> bool {
        self.unregister_auto_flusher();
        let wrote = self.write_or_end(buf, 0);
        wrote.inspect(|&wrote| self.handle_wrote(wrote)).is_some()
    }

    fn send_readable(&self, from: usize) -> bool {
        self.unregister_auto_flusher();
        self.send_readable_without_auto_flusher(from)
    }

    fn send_readable_without_auto_flusher(&self, from: usize) -> bool {
        let base = self.offset.get() as usize + from;
        // No uWS callback from a write or an end re-enters this sink.
        let wrote = self
            .buffer
            .read(|buffer| self.write_or_end(&buffer[base..], from));
        wrote.inspect(|&wrote| self.handle_wrote(wrote)).is_some()
    }

    fn readable_len(&self) -> usize {
        // `handle_wrote` maintains `offset <= buffer.len()`.
        self.buffer.len() - self.offset.get() as usize
    }

    fn append_text(
        &self,
        write: impl FnOnce(&mut Vec<u8>) -> core::result::Result<u32, AllocError>,
    ) -> u32 {
        bun_core::handle_oom(self.buffer.with_taken(write))
    }

    pub(crate) fn on_writable(&self, write_offset: u64, _res: uws::AnyResponse) -> bool {
        // write_offset is the amount of data that was written not how much we need to write
        bun_core::scoped_log!(HTTPServerWritableLog, "onWritable ({})", write_offset);
        // onWritable reset backpressure state to allow flushing
        self.has_backpressure.set(false);
        if self.is_aborted() {
            self.source.get().close(None);
            self.flush_promise();
            self.finalize();
            return false;
        }

        // Streaming-write drain: uWS already holds the data (our buffer is
        // empty), so there is nothing to resend. Resolve any flush(true) waiter
        // and, if the last `write()` returned Backpressure to the source, fire
        // `source.ready()` — `readStreamIntoSink` parks on the controller's
        // onPull (not a flush promise), so without `ready()` the pump never
        // resumes. A `type: "direct"` pull that awaited `flush(true)` resumes
        // via that promise instead, so suppress `ready()` when a flush waiter
        // was just resolved to avoid re-entering the user's pull. Handled
        // before the try_end resend bookkeeping below, which assumes a
        // non-empty buffer.
        if self.readable_len() == 0 {
            if self.is_done() {
                self.source_pending_pull.set(false);
                self.source.get().close(None);
                self.flush_promise();
                self.finalize();
                return true;
            }
            let had_flush_waiter = self.pending_flush().is_some();
            self.flush_promise();
            if self.source_pending_pull.take()
                && !had_flush_waiter
                && !self.is_done()
                && !self.requested_end()
                && !self.has_backpressure()
            {
                self.source.get().ready(None, None);
            }
            return true;
        }

        let mut total_written: u64 = 0;

        // try_end resend vs streaming-write drain:
        // - end_len > 0: the buffer holds the body uWS partially sent via
        //   try_end; `write_offset` is the resume point into that same buffer.
        // - end_len == 0: the buffer holds *new* data the user queued while the
        //   socket was backed up (e.g. write(small) after a write(big) that hit
        //   backpressure). uWS already owns the earlier bytes; send from 0.
        //   `write_offset` is uWS's cumulative response count here and is not a
        //   valid index into our buffer.
        let chunk_start = if self.end_len.get() > 0 {
            // do not write more than available
            (write_offset as BlobSizeType).min(self.buffer.len() as BlobSizeType - 1) as usize
        } else {
            0
        };
        // Capture the chunk length before send.
        let chunk_len = self.readable_len().saturating_sub(chunk_start);
        // if we have nothing to write, we are done
        if chunk_len == 0 {
            if self.is_done() {
                self.source.get().close(None);
                self.flush_promise();
                self.finalize();
                return true;
            }
        } else {
            if !self.send_readable(chunk_start) {
                // if we were unable to send it, retry
                return false;
            }
            total_written = chunk_len as u64;

            if self.requested_end() {
                debug_assert!(self.response_end.get() == ResponseEnd::Ended);
                if let Some(res) = self.res.get() {
                    res.clear_on_writable();
                }
                self.source.get().close(None);
                self.flush_promise();
                self.finalize();
                return true;
            }
        }

        // flush the javascript promise from calling .flush()
        let had_flush_waiter = self.pending_flush().is_some();
        self.flush_promise();

        // pending_flush or callback could have caused another send()
        // so we check again if we should report readiness
        let had_pending_pull = self.source_pending_pull.take();
        if !self.is_done() && !self.requested_end() && !self.has_backpressure() {
            if (total_written > 0 || (had_pending_pull && !had_flush_waiter))
                && self.readable_len() == 0
            {
                self.source
                    .get()
                    .ready(Some(total_written as BlobSizeType), None);
            }
        }

        true
    }

    pub(crate) fn start(&self, stream_start: &Start) -> bun_sys::Result<()> {
        if self.is_aborted() || self.res.get().is_none_or(|res| res.has_responded()) {
            self.mark_done();
            self.source.get().close(None);
            return bun_sys::Result::Ok(());
        }

        self.wrote.set(0);
        self.wrote_at_start_of_flush.set(0);
        self.flush_promise();

        if self.buffer.capacity() == 0 {
            debug_assert!(self.pooled_buffer.is_none());
            if FeatureFlags::HTTP_BUFFER_POOLING {
                if let Some(mut pooled_node) = ByteListPool::get_if_exists() {
                    self.buffer.set(core::mem::take(&mut pooled_node.data));
                    self.pooled_buffer.set(Some(pooled_node));
                }
            }
        }

        self.buffer.clear();

        if let &Start::ChunkSize(chunk_size) = stream_start {
            if chunk_size > 0 {
                self.high_water_mark.set(chunk_size);
            }
        }

        let capacity = self.high_water_mark.get() as usize;
        self.buffer
            .with_taken(|buffer| buffer.try_reserve_exact(capacity))
            .map_err(|_| SysError::oom())?;

        self.state.set(HTTPServerWritableState::Writing);
        self.source.get().start();
        bun_core::scoped_log!(
            HTTPServerWritableLog,
            "start({})",
            self.high_water_mark.get()
        );
        bun_sys::Result::Ok(())
    }

    fn flush_from_js_no_wait(&self) -> JSValue {
        bun_core::scoped_log!(HTTPServerWritableLog, "flushFromJSNoWait");
        JSValue::from(self.flush_no_wait())
    }

    pub(crate) fn flush_no_wait(&self) -> usize {
        if self.has_backpressure_and_is_try_end() || self.is_done() {
            return 0;
        }

        let slice_len = self.readable_len();
        if slice_len == 0 {
            return 0;
        }

        if self.send_readable(0) {
            return slice_len;
        }

        0
    }

    pub(crate) fn flush_from_js(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        wait: bool,
    ) -> bun_sys::Result<JSValue> {
        bun_core::scoped_log!(HTTPServerWritableLog, "flushFromJS({})", wait);
        self.unregister_auto_flusher();

        if !wait {
            return Ok(self.flush_from_js_no_wait());
        }

        if let Some(prom) = self.pending_flush() {
            // A prior `flush(true)` is already waiting on the drain. Push any
            // data buffered since (below highWaterMark) so it reaches uWS now
            // rather than when `on_writable` fires.
            if self.end_len.get() == 0 && !self.is_done() && self.readable_len() > 0 {
                let _ = self.send_readable(0);
            }
            return bun_sys::Result::Ok(prom);
        }

        if self.is_done() {
            return bun_sys::Result::Ok(JSPromise::resolved_promise_value(
                cx.global(),
                JSValue::from(0i32),
            ));
        }

        if !self.has_backpressure_and_is_try_end() {
            let slice_len = self.readable_len();
            if slice_len > 0 {
                let _ = self.send_readable(0);
            }
            // Only resolve once the socket has actually accepted everything;
            // otherwise fall through and let on_writable resolve the promise.
            if !self.has_backpressure.get() {
                return bun_sys::Result::Ok(JSPromise::resolved_promise_value(
                    cx.global(),
                    JSValue::from(slice_len),
                ));
            }
        }
        self.wrote_at_start_of_flush.set(self.wrote.get());
        bun_sys::Result::Ok(self.park_pending_flush(cx.global()))
    }

    pub(crate) fn write(&self, data: &StreamResult<'_>) -> Writable<'_> {
        if self.is_done() || self.requested_end() {
            return Writable::Owned(0);
        }

        let bytes = data.slice();
        let len = bytes.len() as BlobSizeType;
        bun_core::scoped_log!(HTTPServerWritableLog, "write({})", bytes.len());

        if self.buffer.len() == 0 && len >= self.high_water_mark.get() {
            // fast path:
            // - large-ish chunk
            // - no backpressure
            if self.send(bytes) {
                return self.writable_result(len);
            }

            self.buffer.extend_from_slice(bytes);
        } else if self.buffer.len() as BlobSizeType + len >= self.high_water_mark.get() {
            // TODO: attempt to write both in a corked buffer?
            self.buffer.extend_from_slice(bytes);
            if self.send_readable(0) {
                return self.writable_result(len);
            }
        } else {
            // queue the data wait until highWaterMark is reached or the auto flusher kicks in
            self.buffer.extend_from_slice(bytes);
        }

        self.register_auto_flusher();

        self.writable_result(len)
    }

    pub(crate) fn write_latin1(&self, data: &StreamResult<'_>) -> Writable<'_> {
        if self.is_done() || self.requested_end() {
            return Writable::Owned(0);
        }

        if self.res.get().is_none_or(|res| res.has_responded()) {
            self.source.get().close(None);
            self.mark_done();
            return Writable::Done;
        }

        let bytes = data.slice();
        let len = bytes.len() as BlobSizeType;
        bun_core::scoped_log!(HTTPServerWritableLog, "writeLatin1({})", bytes.len());

        if self.buffer.len() == 0 && len >= self.high_water_mark.get() {
            let mut do_send = true;
            // common case
            if strings::is_all_ascii(bytes) {
                // fast path:
                // - large-ish chunk
                // - no backpressure
                if self.send(bytes) {
                    return self.writable_result(len);
                }
                do_send = false;
            }

            self.append_text(|buffer| buffer.write_latin1(bytes));

            if do_send {
                if self.send_readable(0) {
                    return self.writable_result(len);
                }
            }
        } else if self.buffer.len() as BlobSizeType + len >= self.high_water_mark.get() {
            // kinda fast path:
            // - combined chunk is large enough to flush automatically
            // - no backpressure
            self.append_text(|buffer| buffer.write_latin1(bytes));
            if self.send_readable(0) {
                return self.writable_result(len);
            }
        } else {
            self.append_text(|buffer| buffer.write_latin1(bytes));
        }

        self.register_auto_flusher();

        self.writable_result(len)
    }

    pub(crate) fn write_utf16(&self, text: &[u16]) -> Writable<'_> {
        if self.is_done() || self.requested_end() {
            return Writable::Owned(0);
        }

        if self.res.get().is_none_or(|res| res.has_responded()) {
            self.source.get().close(None);
            self.mark_done();
            return Writable::Done;
        }

        bun_core::scoped_log!(HTTPServerWritableLog, "writeUTF16({})", size_of_val(text));

        // we must always buffer UTF-16
        // we assume the case of all-ascii UTF-16 string is pretty uncommon
        let written = self.append_text(|buffer| buffer.write_utf16(text));

        let readable_len = self.readable_len();
        if readable_len >= self.high_water_mark.get() as usize || self.has_backpressure() {
            if self.send_readable(0) {
                return self.writable_result(written as BlobSizeType);
            }
        }

        self.register_auto_flusher();
        self.writable_result(written as BlobSizeType)
    }

    pub(crate) fn mark_done(&self) {
        self.set_done();
        self.unregister_auto_flusher();
    }

    /// `controller.close()`: flush and end like `controller.end()`; the owner awaits any parked `pending_flush`.
    pub(crate) fn end(&self, _err: Option<SysError>) -> bun_sys::Result<()> {
        self.finish(&self.global_this.get());
        Ok(())
    }

    /// The source failed (`close(error)`, an errored pump): drop what is buffered and finish the sink; the owner closes the response as incomplete.
    pub(crate) fn fail(&self) {
        bun_core::scoped_log!(HTTPServerWritableLog, "fail()");

        if self.requested_end() {
            return;
        }

        self.buffer.clear();
        self.offset.set(0);
        self.source.get().close(None);
        self.mark_done();
        self.finalize();
    }

    pub(crate) fn end_from_js(&self, cx: &bun_jsc::JsThread<'_>) -> JSValue {
        self.finish(cx.global())
    }

    fn finish(&self, global_this: &JSGlobalObject) -> JSValue {
        bun_core::scoped_log!(HTTPServerWritableLog, "endFromJS()");

        if self.requested_end() {
            return JSValue::from(0i32);
        }

        if self.is_done() || self.res.get().is_none_or(|res| res.has_responded()) {
            self.response_end.set(ResponseEnd::Requested);
            self.source.get().close(None);
            self.mark_done();
            self.finalize();
            return JSValue::from(0i32);
        }

        self.response_end.set(ResponseEnd::Requested);
        let readable_len = self.readable_len();
        self.end_len.set(readable_len);

        if readable_len > 0 {
            if !self.send_readable(0) {
                return self.park_pending_flush(global_this);
            }
        } else if let Some(res) = self.res.get() {
            res.end(b"", false);
            self.mark_response_ended();
        }

        debug_assert!(self.response_end.get() == ResponseEnd::Ended);
        self.mark_done();
        self.flush_promise();
        self.source.get().close(None);
        self.finalize();

        JSValue::from(self.wrote.get())
    }

    /// The response is gone, so this sink never writes again.
    pub(crate) fn revoke_response(&self) {
        self.state.set(HTTPServerWritableState::Aborted);
        self.res.clear();
        self.unregister_auto_flusher();
    }

    /// Returns the source for the caller to abort: the controller's JS `onClose` can free this sink.
    #[must_use]
    pub(crate) fn abort(&self) -> SourceHandle {
        bun_core::scoped_log!(HTTPServerWritableLog, "onAborted()");
        self.revoke_response();
        self.flush_promise();
        self.finalize();
        self.source.get()
    }

    /// Returns true if the sink ended the response, parked an `end()` or queued a flush. Each completes the head.
    pub(crate) fn sends_head_itself(&self) -> bool {
        self.requested_end() || (self.auto_flusher.registered.get() && self.readable_len() > 0)
    }

    fn unregister_auto_flusher(&self) {
        if self.auto_flusher.registered.get() {
            let vm = self.global_this.get().bun_vm();
            AutoFlusher::unregister_deferred_microtask_with_type_unchecked::<Self>(self, vm);
        }
    }

    fn register_auto_flusher(&self) {
        let Some(res) = self.res.get() else { return };
        // Reset per-enqueue so a long stream of
        // sub-highWaterMark writes between auto-flushes still bumps the idle
        // timeout.
        res.reset_timeout();
        if !self.auto_flusher.registered.get() {
            let vm = self.global_this.get().bun_vm();
            AutoFlusher::register_deferred_microtask_with_type_unchecked::<Self>(self, vm);
        }
    }

    pub(crate) fn on_auto_flush(&self) -> bool {
        bun_core::scoped_log!(HTTPServerWritableLog, "onAutoFlush()");
        if self.is_done() {
            self.auto_flusher.registered.set(false);
            return false;
        }

        let readable_len = self.readable_len();

        if self.has_backpressure_and_is_try_end() || readable_len == 0 {
            self.auto_flusher.registered.set(false);
            return false;
        }

        if !self.send_readable_without_auto_flusher(0) {
            self.auto_flusher.registered.set(true);
            return true;
        }
        self.auto_flusher.registered.set(false);

        if self.requested_end() {
            debug_assert!(self.response_end.get() == ResponseEnd::Ended);
            if let Some(res) = self.res.get() {
                res.clear_on_writable();
            }
            self.source.get().close(None);
            self.flush_promise();
            self.finalize();
        }
        false
    }

    /// Hand the pool checkout back with the (emptied) buffer; `false` when nothing was checked out.
    fn release_pooled_buffer(&self) -> bool {
        let Some(mut pooled) = self.pooled_buffer.take() else {
            return false;
        };
        self.buffer.clear();
        if self.buffer.capacity() > 64 * 1024 {
            self.buffer.set(Vec::new());
        }
        self.buffer.swap(Cell::from_mut(&mut pooled.data));
        ByteListPool::release(pooled);
        true
    }

    /// This can be called _many_ times for the same instance
    /// so it must zero out state instead of make it
    pub(crate) fn finalize(&self) {
        bun_core::scoped_log!(HTTPServerWritableLog, "finalize()");
        if !self.is_done() {
            self.unregister_auto_flusher();
            if let Some(res) = self.res.get() {
                // The body is finished; drop the drain callback so the owning
                // RequestContext is not re-entered for a sink that will never
                // write again. onAborted/onData stay installed — clearing them
                // here would drop the holder's pointer (and on H3, where the
                // stream is freed after FIN, leave it dangling).
                res.clear_on_writable();
            }
            let _ = self.flush_no_wait();
            self.set_done();

            // When the sink already ended the response through uWS
            // (`res.end()`/`try_end` drained, which wrote the terminating
            // chunk and `markDone()`d the response), `end_stream()` would
            // write a second `0\r\n\r\n` that corrupts the next response on a
            // keep-alive connection.
            if self.response_end.get() != ResponseEnd::Ended {
                if let Some(res) = self.res.get() {
                    // is actually fine to call this if the socket is closed because of flushNoWait, the free will be defered by usockets
                    res.end_stream(false);
                }
            }
        }

        if !FeatureFlags::HTTP_BUFFER_POOLING {
            debug_assert!(self.pooled_buffer.is_none());
        }

        if self.release_pooled_buffer() || self.buffer.capacity() == 0 {
            return;
        }
        if FeatureFlags::HTTP_BUFFER_POOLING && !ByteListPool::full() {
            let buffer = self.buffer.take();
            ByteListPool::push(buffer);
        } else {
            // Don't release this buffer until the sink is dropped
            self.buffer.clear();
        }
    }

    /// The unsettled `flush(true)` / `end()` promise, held by the controller cell.
    pub(crate) fn pending_flush(&self) -> Option<JSValue> {
        self.pipe.done()
    }

    /// Empty if there is none.
    pub(crate) fn take_pending_flush(&self) -> JSValue {
        self.pipe.take_done()
    }

    fn park_pending_flush(&self, global_this: &JSGlobalObject) -> JSValue {
        // end() while a flush(true) waits on the same drain: one promise settles both.
        if let Some(parked) = self.pending_flush() {
            return parked;
        }
        let promise = JSPromise::create(global_this).to_js();
        self.global_this.set(BackRef::new(global_this));
        self.pipe.set_done(promise);
        promise
    }

    /// Settle a parked `write()` and the pending `flush(true)`/`end()` promise.
    /// Terminal like the settle primitives (`Pending::run`): both resolve with
    /// values built here.
    pub(crate) fn flush_promise(&self) {
        // Settle any `write()` → `Pending` promise first so a parked JS writer
        // wakes on every drain/teardown path that reaches here.
        self.pending.run();
        if let Some(prom) = self.take_pending_flush().as_promise() {
            bun_core::scoped_log!(HTTPServerWritableLog, "flushPromise()");

            let _keep = ::bun_jsc::EnsureStillAlive(prom.to_js());
            let flushed = (self.wrote.get()).saturating_sub(self.wrote_at_start_of_flush.get());
            let result = prom.resolve(&self.global_this.get(), JSValue::js_number(flushed as f64));
            // `this.wrote_at_start_of_flush = this.wrote` must read `this.wrote`
            // AFTER resolve, which may reenter JS and mutate `wrote`. Read it here,
            // not before the call.
            self.wrote_at_start_of_flush.set(self.wrote.get());
            crate::dispatch::fold(result);
        }
    }
}

impl<const SSL: bool> crate::webcore::sink::JsSinkType for HTTPServerWritable<SSL> {
    const NAME: &'static str = Self::NAME;

    crate::impl_js_sink_forwarders!();

    fn end_from_js(&self, cx: &bun_jsc::JsThread<'_>) -> bun_sys::Result<JSValue> {
        Ok(Self::end_from_js(self, cx))
    }
}

impl<const SSL: bool> crate::webcore::sink::ControlledSink for HTTPServerWritable<SSL> {
    fn to_any_sink(this: NonNull<Self>) -> AnyControlledSink {
        if SSL {
            AnyControlledSink::HTTPSResponseSink(this.cast())
        } else {
            AnyControlledSink::HTTPResponseSink(this.cast())
        }
    }

    fn close_with_error(&self, _: &JSGlobalObject, _: JSValue) -> bun_sys::Result<()> {
        self.fail();
        bun_sys::Result::Ok(())
    }
    fn source(&self) -> &Cell<SourceHandle> {
        &self.source
    }
}

pub(crate) type HTTPSResponseSink = HTTPServerWritable<true>;
pub(crate) type HTTPResponseSink = HTTPServerWritable<false>;

// ──────────────────────────────────────────────────────────────────────────
// BufferAction
// ──────────────────────────────────────────────────────────────────────────
pub(crate) struct BufferAction {
    consumer: BufferConsumer,
    /// The context whose script asked (as `PendingRead`).
    context: bun_jsc::ContextId,
}

enum BufferConsumer {
    Promise(BufferActionTag, JSPromiseStrong),
    /// With the stream, which nothing else may hold. `None` once it has been called. Not an `OnReceiveValue`: dropping one can end a
    /// request, so `--trim` could no longer remove the server.
    Write(Option<CollectedWrite>),
}

struct CollectedWrite {
    task: Box<WriteFileWaitFromLockedValueTask>,
    then: WriteFileThen,
    source: BackRef<crate::webcore::byte_stream::Source>,
    /// Roots `source`.
    _stream: jsc::strong::Optional,
}

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum BufferActionTag {
    Text,
    ArrayBuffer,
    Blob,
    Bytes,
    Json,
}

impl BufferAction {
    /// Also returns the promise.
    pub(crate) fn new(tag: BufferActionTag, cx: &bun_jsc::JsThread<'_>) -> (Self, JSValue) {
        let promise = JSPromiseStrong::init(cx.global());
        let value = promise.value();
        let action = Self {
            consumer: BufferConsumer::Promise(tag, promise),
            context: cx.context().id(),
        };
        (action, value)
    }

    pub(crate) fn for_write(
        task: Box<WriteFileWaitFromLockedValueTask>,
        then: WriteFileThen,
        source: BackRef<crate::webcore::byte_stream::Source>,
        stream: JSValue,
        cx: &bun_jsc::JsThread<'_>,
    ) -> Self {
        Self {
            consumer: BufferConsumer::Write(Some(CollectedWrite {
                task,
                then,
                source,
                _stream: jsc::strong::Optional::create(stream, cx.global()),
            })),
            context: cx.context().id(),
        }
    }

    /// Settle the buffered `text()`/`json()`/`bytes()`/`blob()` promise.
    /// Terminal like the other settle primitives (`Pending::run`).
    pub(crate) fn fulfill(&mut self, global: &JSGlobalObject, blob: &mut AnyBlob) {
        let entered = global.bun_vm().enter_context(self.context);
        match &mut self.consumer {
            BufferConsumer::Promise(tag, promise) => {
                let settled = blob.wrap(
                    jsc::AnyPromise(promise.swap()),
                    &global.js_thread(entered.context()),
                    *tag,
                );
                crate::dispatch::fold(settled);
            }
            BufferConsumer::Write(write) => {
                if let Some(write) = write.take() {
                    write.source.end_locked_stream(None);
                    let content = core::mem::replace(blob, AnyBlob::from_owned_slice(Vec::new()));
                    crate::dispatch::fold((write.then)(write.task, &mut BodyValue::from(content)));
                }
            }
        }
    }

    /// Terminal like [`fulfill`](Self::fulfill).
    pub(crate) fn reject(&mut self, global: &JSGlobalObject, err: &StreamError) {
        let _context = global.bun_vm().enter_context(self.context);
        match &mut self.consumer {
            BufferConsumer::Promise(_, promise) => {
                let settled = promise.swap().reject(global, Ok(err.to_js(global)));
                crate::dispatch::fold(settled);
            }
            BufferConsumer::Write(write) => {
                if let Some(write) = write.take() {
                    write.source.end_locked_stream(Some(err));
                    let err = jsc::strong::Optional::create(err.to_js(global), global);
                    let mut body = BodyValue::Error(ValueError::JSValue(err));
                    crate::dispatch::fold((write.then)(write.task, &mut body));
                }
            }
        }
    }
}

// JSPromiseStrong implements Drop, so the struct drops it automatically — no explicit
// `impl Drop for BufferAction` needed.

// ──────────────────────────────────────────────────────────────────────────
// ReadResult
// ──────────────────────────────────────────────────────────────────────────
