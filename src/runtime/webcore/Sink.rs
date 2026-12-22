use core::cell::Cell;
use core::mem::ManuallyDrop;
use core::ops::Deref;
use core::ptr::NonNull;

use crate::api::bun_subprocess::Subprocess;
use crate::api::html_rewriter::RewriterPipe;
use crate::generated_bindgen::sink::{
    ArrayBufferSinkStartOptions, FileSinkStartOptions, NetworkSinkStartOptions,
    ReadableSinkControllerStartOptions, SinkChunk, SinkFd, js_ReadableSinkController as js,
};
use crate::webcore::fetch::FetchRequestBodySink;
use crate::webcore::file_sink::FileSink;
use crate::webcore::readable_stream::ReadableStream;
use crate::webcore::s3::multipart::NetworkSink;
use crate::webcore::streams::{
    self, HTTPResponseSink, HTTPSResponseSink, Result::Temporary, SourceHandle, Writable,
};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload, JsScope, JsWrapper};
use bun_jsc::{
    ErrorCode, JSGlobalObject, JSValue, JsClass, JsError, JsResult, JsThread, SysErrorJsc as _,
};
use bun_ptr::{CellExt as _, RefPtr};
use bun_removable_features::removable_body_behind_value;
use bun_sys::{self as sys, Error as SysError};

pub(crate) use crate::webcore::array_buffer_sink::ArrayBufferSink;

/// Emits the `JsSinkType` items that every sink forwards 1:1 to an inherent
/// method of the same name (`memory_cost`, `write_bytes` -> `write`,
/// `write_utf16`, `write_latin1`, `end`, `flush_from_js`, `start`).
/// Invoke inside the `impl JsSinkType for T` block; `Self::name` resolves to
/// the inherent method ahead of the trait item being defined, so the forward
/// does not recurse. `end_from_js` differs per sink and stays hand-written.
#[macro_export]
macro_rules! impl_js_sink_forwarders {
    // `start` also wants the context of the script that starts the sink.
    (start_takes_context) => {
        $crate::impl_js_sink_forwarders!(@common);
        fn start(
            &self,
            config: $crate::webcore::streams::Start,
            context: &::bun_jsc::ScriptExecutionContext,
        ) -> ::bun_sys::Result<()> {
            Self::start(self, &config, context)
        }
    };
    () => {
        $crate::impl_js_sink_forwarders!(@common);
        fn start(
            &self,
            config: $crate::webcore::streams::Start,
            _context: &::bun_jsc::ScriptExecutionContext,
        ) -> ::bun_sys::Result<()> {
            Self::start(self, &config)
        }
    };
    (@common) => {
        fn memory_cost(&self) -> usize {
            Self::memory_cost(self)
        }
        fn write_bytes(
            &self,
            data: &$crate::webcore::streams::Result<'_>,
        ) -> $crate::webcore::streams::Writable<'_> {
            Self::write(self, data)
        }
        fn write_utf16(&self, text: &[u16]) -> $crate::webcore::streams::Writable<'_> {
            Self::write_utf16(self, text)
        }
        fn write_latin1(
            &self,
            data: &$crate::webcore::streams::Result<'_>,
        ) -> $crate::webcore::streams::Writable<'_> {
            Self::write_latin1(self, data)
        }
        fn end(&self, err: ::core::option::Option<::bun_sys::Error>) -> ::bun_sys::Result<()> {
            Self::end(self, err)
        }
        fn flush_from_js(
            &self,
            cx: &::bun_jsc::JsThread<'_>,
            wait: bool,
        ) -> ::bun_sys::Result<::bun_jsc::JSValue> {
            Self::flush_from_js(self, cx, wait)
        }
    };
}

/// What [`JSSink`] and [`ReadableSinkController`] call on a sink.
pub(crate) trait JsSinkType: Sized + 'static {
    const NAME: &'static str;

    fn memory_cost(&self) -> usize;
    fn write_bytes(&self, data: &streams::Result<'_>) -> Writable<'_>;
    fn write_utf16(&self, text: &[u16]) -> Writable<'_>;
    fn write_latin1(&self, data: &streams::Result<'_>) -> Writable<'_>;
    fn end(&self, err: Option<SysError>) -> sys::Result<()>;
    fn end_from_js(&self, cx: &JsThread<'_>) -> sys::Result<JSValue>;
    fn flush_from_js(&self, cx: &JsThread<'_>, wait: bool) -> sys::Result<JSValue>;
    fn start(
        &self,
        config: streams::Start,
        context: &bun_jsc::ScriptExecutionContext,
    ) -> sys::Result<()>;
    fn has_pending_write(&self) -> bool {
        false
    }
    fn protect_js_wrapper(&self, _global: &JSGlobalObject, _this_value: JSValue) {}
    fn update_ref(&self, _value: bool) {}
    fn get_fd(&self) -> Option<i32> {
        None
    }
}

/// A sink that script holds through a [`JSSink`].
pub(crate) trait WrappedSink: JsSinkType {
    /// Keeps the sink alive. Dropped by `close()`, or inside a GC sweep.
    type Wrapped: Deref<Target = Self>;
    /// Called just before the JS object drops `this`.
    fn wrapper_detached(_this: &Self::Wrapped) {}
    /// A new ref, for a sink whose methods can run script.
    fn ref_guard(_this: &Self::Wrapped) -> Option<Self::Wrapped> {
        None
    }
}

/// A sink that a stream writes to through a [`ReadableSinkController`].
pub(crate) trait ControlledSink: JsSinkType {
    fn to_any_sink(this: NonNull<Self>) -> AnyControlledSink;

    /// Once per controller, on every detach path including its `Drop`. A sink
    /// co-owned by another GC cell releases the controller's claim here (sweep
    /// order between the two cells is unspecified, so neither destructor alone
    /// may free it). Never free the allocation inline: the caller holds
    /// `&Self` and the controller keeps using the sink in the same frame;
    /// defer a last-owner free to the event loop.
    fn controller_detached(&self) {}

    /// The source failed, so the bytes written so far are a truncated body:
    /// `controller.close(error)` with a truthy argument, or the pump's close
    /// for an errored stream, whose `reason` may be nullish. The default keeps
    /// the clean end for sinks whose owner handles the pump promise rejection.
    fn close_with_error(&self, _global: &JSGlobalObject, _reason: JSValue) -> sys::Result<()> {
        self.end(None)
    }

    fn source(&self) -> &Cell<SourceHandle>;
}

// ──────────────────────────────────────────────────────────────────────────
// What a sink's JS object and a controller both do
// ──────────────────────────────────────────────────────────────────────────

#[cold]
fn throw_already_closed(global: &JSGlobalObject, name: &str) -> JsError {
    global.throw(format_args!(
        "This {name} has already been closed. A \"direct\" ReadableStream terminates its underlying socket once `async pull()` returns.",
    ))
}

#[cold]
fn throw_invalid_chunk(global: &JSGlobalObject, chunk: JSValue) -> JsError {
    let code = if chunk.is_undefined_or_null() {
        ErrorCode::STREAM_NULL_VALUES
    } else {
        ErrorCode::INVALID_ARG_TYPE
    };
    global.throw_value(global.to_type_error(
        code,
        format_args!("write() expects a string, ArrayBufferView, or ArrayBuffer"),
    ))
}

/// `Err` is a chunk of an unsupported type: pass it to [`throw_invalid_chunk`].
fn write_chunk<'a, T: JsSinkType>(
    sink: &T,
    cx: &mut JsScope<'a>,
    chunk: SinkChunk<'a>,
) -> Result<JSValue, JSValue> {
    // The chunk's argument slot holds the bytes for the call, and the sink copies what it keeps.
    let written = match chunk {
        SinkChunk::Bytes(buffer) => buffer.with_bytes(&cx.heap, |bytes| {
            if bytes.is_empty() {
                return Writable::Owned(0);
            }
            sink.write_bytes(&Temporary(bytes))
        }),
        SinkChunk::Text(text) if text.is_empty() => return Ok(JSValue::js_number(0.0)),
        SinkChunk::Text(text) if text.is_utf16() => sink.write_utf16(text.utf16()),
        SinkChunk::Text(text) => sink.write_latin1(&Temporary(text.latin1())),
        SinkChunk::Other(value) => return Err(value.to_js()),
    };
    Ok(written.to_js(&cx.js_thread()))
}

fn write_bytes_to_sink<T: JsSinkType>(sink: &T, global: &JSGlobalObject, bytes: &[u8]) -> JSValue {
    sink.write_bytes(&Temporary(bytes))
        .to_js(&global.js_thread_of_caller())
}

/// A sink can leave an exception pending and return no error. A termination stays pending: `BunStreamSource.cpp` stops on it.
fn pending_exception_or<R>(global: &JSGlobalObject, result: sys::Result<R>) -> JsResult<R> {
    if global.has_exception() {
        return Err(JsError::Thrown);
    }
    result.map_err(|error| error.throw(global))
}

/// `reason` is `None` for a clean close.
fn close_sink<T: ControlledSink>(
    sink: &T,
    global: &JSGlobalObject,
    reason: Option<JSValue>,
) -> sys::Result<()> {
    match reason {
        None => sink.end(None),
        Some(reason) => sink.close_with_error(global, reason),
    }
}

/// `SourceHandle::JSController` does not root the controller, so once it detaches the source must not fire. A sink that was assigned to another stream since holds the newer controller.
fn controller_detached<T: ControlledSink>(sink: &T, controller: JSValue) {
    let source = sink.source();
    if matches!(source.get(), SourceHandle::JSController(held) if held == controller) {
        source.set(SourceHandle::None);
    }
    sink.controller_detached();
}

fn sink_memory_cost<T: JsSinkType>(sink: &T) -> usize {
    size_of::<T>() + sink.memory_cost()
}

// ──────────────────────────────────────────────────────────────────────────
// JSSink
// ──────────────────────────────────────────────────────────────────────────

/// What the JS object of an `ArrayBufferSink`, a `FileSink` or a `NetworkSink` holds.
pub(crate) struct JSSink<T: WrappedSink> {
    /// `None` after `close()`.
    sink: Cell<Option<T::Wrapped>>,
    ref_count: Cell<i32>,
    /// Notified that its stdin is gone when the object closes or is collected.
    /// `ManuallyDrop`: `notify_subprocess` drops the ref, in a body that `--trim` can remove.
    subprocess: ManuallyDrop<Cell<Option<RefPtr<Subprocess>>>>,
}

impl<T: WrappedSink> JSSink<T> {
    fn new(sink: T::Wrapped, subprocess: Option<RefPtr<Subprocess>>) -> Self {
        Self {
            sink: Cell::new(Some(sink)),
            ref_count: Cell::new(1),
            subprocess: ManuallyDrop::new(Cell::new(subprocess)),
        }
    }

    /// The object appears closed while `f` runs: `f` runs no script, and returns errors for the caller to throw.
    pub(crate) fn with_taken_sink<R>(&self, f: impl FnOnce(&T) -> R) -> Option<R> {
        self.sink.read(|sink| sink.as_deref().map(f))
    }

    /// `None` if the object is closed or the sink has no `ref_guard`.
    pub(crate) fn clone_sink(&self) -> Option<T::Wrapped> {
        self.sink.read(|sink| T::ref_guard(sink.as_ref()?))
    }

    fn with_sink<R>(&self, f: impl FnOnce(&T) -> R) -> Option<R> {
        match self.clone_sink() {
            Some(sink) => Some(f(&sink)),
            None => self.with_taken_sink(f),
        }
    }

    fn or_throw_closed<R>(global: &JSGlobalObject, result: Option<R>) -> JsResult<R> {
        result.ok_or_else(|| throw_already_closed(global, T::NAME))
    }

    fn notify_subprocess(&self) {
        if let Some(subprocess) = self.subprocess.take() {
            removable_body_behind_value!(Spawn, {
                subprocess.on_stdin_destroyed();
                drop(subprocess);
            });
        }
    }

    /// Drops the ref without notifying: the process has exited.
    pub(crate) fn release_subprocess(&self) {
        self.subprocess.set(None);
    }

    pub(crate) fn memory_cost(&self) -> usize {
        // Writes the cell on a marking thread: JavaScript is stopped, and the snapshot builder's mutex orders the calls.
        self.with_taken_sink(sink_memory_cost).unwrap_or(0)
    }

    pub(crate) fn close(&self, cx: &mut JsScope<'_>) -> JsResult<()> {
        let Some(sink) = self.sink.take() else {
            return Ok(());
        };
        let result = pending_exception_or(cx.global(), sink.end(None));
        self.notify_subprocess();
        T::wrapper_detached(&sink);
        result
    }

    pub(crate) fn flush(&self, cx: &mut JsScope<'_>, wait: Option<bool>) -> JsResult<JSValue> {
        let flush = |sink: &T| sink.flush_from_js(&cx.js_thread(), wait == Some(true));
        // Only the Windows writer calls its handler from `flush`.
        let result = if cfg!(windows) {
            self.with_sink(flush)
        } else {
            self.with_taken_sink(flush)
        };
        Self::or_throw_closed(cx.global(), result)?.map_err(|error| error.throw(cx.global()))
    }

    pub(crate) fn end<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
    ) -> JsResult<JSValue> {
        let result = self.with_sink(|sink| {
            let result = sink.end_from_js(&cx.js_thread());
            // The object stays attached and alive so that the pending write can resolve its promise.
            if sink.has_pending_write() {
                sink.protect_js_wrapper(cx.global(), this_value.to_js());
            }
            result
        });
        Self::or_throw_closed(cx.global(), result)?.map_err(|error| error.throw(cx.global()))
    }

    fn start_with_config(&self, cx: &mut JsScope<'_>, config: streams::Start) -> JsResult<()> {
        let result = self.with_sink(|sink| sink.start(config, cx.js_thread().context()));
        Self::or_throw_closed(cx.global(), result)?.map_err(|error| error.throw(cx.global()))
    }

    pub(crate) fn write<'a>(
        &self,
        cx: &mut JsScope<'a>,
        chunk: SinkChunk<'a>,
    ) -> JsResult<JSValue> {
        let result = self.with_sink(|sink| write_chunk(sink, cx, chunk));
        Self::or_throw_closed(cx.global(), result)?
            .map_err(|chunk| throw_invalid_chunk(cx.global(), chunk))
    }

    pub(crate) fn r#ref(&self) {
        self.with_taken_sink(|sink| {
            self.ref_count.set(self.ref_count.get() + 1);
            if self.ref_count.get() == 1 {
                sink.update_ref(true);
            }
        });
    }

    pub(crate) fn unref(&self) {
        self.with_taken_sink(|sink| {
            self.ref_count.set((self.ref_count.get() - 1).max(0));
            if self.ref_count.get() == 0 {
                sink.update_ref(false);
            }
        });
    }

    pub(crate) fn get_fd(&self) -> SinkFd {
        match self.with_taken_sink(T::get_fd) {
            None => SinkFd::Closed,
            Some(fd) => fd.map_or(SinkFd::None, SinkFd::Fd),
        }
    }
}

impl<T: WrappedSink> JSSink<T>
where
    Self: JsClass,
{
    pub(crate) fn create_object(
        global: &JSGlobalObject,
        sink: T::Wrapped,
        subprocess: Option<RefPtr<Subprocess>>,
    ) -> JSValue {
        Self::new(sink, subprocess).to_js(global)
    }
}

impl JSSink<ArrayBufferSink> {
    pub(crate) fn constructor() -> Self {
        Self::new(Box::default(), None)
    }

    pub(crate) fn call<'a>(heap: &JsHeap<'a>) -> JsWrapper<'a, Self> {
        Self::constructor().into_js(heap)
    }

    pub(crate) fn start(
        &self,
        cx: &mut JsScope<'_>,
        options: &ArrayBufferSinkStartOptions,
    ) -> JsResult<()> {
        self.start_with_config(cx, streams::Start::array_buffer_sink(options))
    }
}

impl JSSink<FileSink> {
    pub(crate) fn start(
        &self,
        cx: &mut JsScope<'_>,
        options: &FileSinkStartOptions<'_>,
    ) -> JsResult<()> {
        self.start_with_config(cx, streams::Start::file_sink(&options.path, options.fd))
    }
}

impl JSSink<NetworkSink> {
    pub(crate) fn start(
        &self,
        cx: &mut JsScope<'_>,
        options: &NetworkSinkStartOptions,
    ) -> JsResult<()> {
        self.start_with_config(cx, streams::Start::chunk_size(options.high_water_mark))
    }
}

impl<T: WrappedSink> Drop for JSSink<T> {
    fn drop(&mut self) {
        self.notify_subprocess();
        if let Some(sink) = self.sink.get_mut() {
            T::wrapper_detached(sink);
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// ReadableSinkController
// ──────────────────────────────────────────────────────────────────────────

/// The sink of a [`ReadableSinkController`].
#[derive(Copy, Clone)]
pub(crate) enum AnyControlledSink {
    FileSink(NonNull<FileSink>),
    RewriterPipe(NonNull<RewriterPipe>),
    HTTPResponseSink(NonNull<HTTPResponseSink>),
    HTTPSResponseSink(NonNull<HTTPSResponseSink>),
    NetworkSink(NonNull<NetworkSink>),
    FetchRequestBodySink(NonNull<FetchRequestBodySink>),
}

/// A borrow of the sink of an attached controller.
#[derive(Copy, Clone)]
enum AttachedSink<'a> {
    /// A call that can run script takes a `ref_guard()`: script can release every other ref.
    FileSink(&'a FileSink),
    RewriterPipe(&'a RewriterPipe),
    HTTPResponseSink(&'a HTTPResponseSink),
    HTTPSResponseSink(&'a HTTPSResponseSink),
    NetworkSink(&'a NetworkSink),
    FetchRequestBodySink(&'a FetchRequestBodySink),
}

impl AttachedSink<'_> {
    /// A `RewriterPipe` reads `bytes` while it runs script, without the copy that `write_bytes` makes.
    fn write_in_place(&self, global: &JSGlobalObject, bytes: &[u8]) -> JSValue {
        // Not `self` by value: the guard can be the last ref, and the referent of a parameter must outlive the call.
        match *self {
            Self::FileSink(sink) => write_bytes_to_sink(&*sink.ref_guard(), global, bytes),
            Self::RewriterPipe(sink) => removable_body_behind_value!(HtmlRewriter, {
                sink.write(&Temporary(bytes))
                    .to_js(&global.js_thread_of_caller())
            }),
            Self::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { write_bytes_to_sink(sink, global, bytes) })
            }
            Self::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { write_bytes_to_sink(sink, global, bytes) })
            }
            Self::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { write_bytes_to_sink(sink, global, bytes) })
            }
            Self::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { write_bytes_to_sink(sink, global, bytes) })
            }
        }
    }
}

/// Writes to a native sink on behalf of a stream: it is the `controller` of a
/// `type: "direct"` stream, and what the pump of any other stream writes to.
///
/// Generated code calls the `&self` methods. A sink calls the functions that take
/// `controller: JSValue`, which it keeps as its `source()` or in its `PipeCell`.
pub(crate) struct ReadableSinkController {
    /// Dangles once detached: read it through `sink()`. After that only the variant is used.
    sink: AnyControlledSink,
    is_detached: Cell<bool>,
    /// The destination went away (peer abort, write error) before the source closed the controller.
    destination_closed: Cell<bool>,
}

impl ReadableSinkController {
    /// SAFETY: `sink` stays valid until the controller is detached and every call from it into `sink` has returned.
    pub(crate) unsafe fn create<T: ControlledSink>(
        global: &JSGlobalObject,
        sink: NonNull<T>,
    ) -> JSValue {
        Self {
            sink: T::to_any_sink(sink),
            is_detached: Cell::new(false),
            destination_closed: Cell::new(false),
        }
        .to_js(global)
    }

    /// Pump `stream` into the sink through `controller`, stored in `source`, the
    /// sink's `source()`. It is installed before the pump starts because the
    /// pump drains whatever the stream already holds (user code included)
    /// before returning, and a sink failing in there detaches its `source()`.
    pub(crate) fn assign_to_stream(
        global: &JSGlobalObject,
        stream: JSValue,
        controller: JSValue,
        source: &Cell<SourceHandle>,
    ) -> JSValue {
        source.set(SourceHandle::JSController(controller));
        let result = js::assign_to_stream(controller, global, stream);
        // Setup threw, so nothing will close the controller: detach it while the sink is live.
        if result.to_error().is_some() {
            crate::dispatch::fold(Self::detach(controller, global));
        }
        result
    }

    /// The stream that is pumped. `None` once it has ended.
    pub(crate) fn stream(controller: JSValue) -> Option<ReadableStream> {
        let stream = js::pipe_stream(controller);
        match stream.is_empty() {
            true => None,
            false => ReadableStream::from_js_direct(stream),
        }
    }

    pub(crate) fn detach(controller: JSValue, global: &JSGlobalObject) -> JsResult<()> {
        let this = controller
            .as_class_ref::<Self>()
            .expect("a ReadableSinkController");
        this.detach_with_reason(global, None)
    }

    /// [`detach`](Self::detach) for the `Drop` of the sink, which is not borrowed again.
    pub(crate) fn detach_dropped_sink(
        controller: JSValue,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        let this = controller
            .as_class_ref::<Self>()
            .expect("a ReadableSinkController");
        this.is_detached.set(true);
        this.detach_with_reason(global, None)
    }

    /// The sink closed underneath its source.
    pub(crate) fn on_close(
        controller: JSValue,
        global: &JSGlobalObject,
        reason: JSValue,
    ) -> JsResult<()> {
        let this = controller
            .as_class_ref::<Self>()
            .expect("a ReadableSinkController");
        this.destination_closed.set(true);
        js::on_close(controller, global, reason, /* sink_closed */ true)
    }

    fn this_value(&self) -> JSValue {
        // SAFETY: `create` is the only constructor, and it gives the controller to its JS object.
        unsafe { self.wrapper_value() }
    }

    fn sink(&self) -> Option<AttachedSink<'_>> {
        use {AnyControlledSink as Any, AttachedSink as Attached};
        if self.is_detached.get() {
            return None;
        }
        // SAFETY: the contract of `create`.
        Some(unsafe {
            match self.sink {
                Any::FileSink(sink) => Attached::FileSink(sink.as_ref()),
                Any::RewriterPipe(sink) => Attached::RewriterPipe(sink.as_ref()),
                Any::HTTPResponseSink(sink) => Attached::HTTPResponseSink(sink.as_ref()),
                Any::HTTPSResponseSink(sink) => Attached::HTTPSResponseSink(sink.as_ref()),
                Any::NetworkSink(sink) => Attached::NetworkSink(sink.as_ref()),
                Any::FetchRequestBodySink(sink) => Attached::FetchRequestBodySink(sink.as_ref()),
            }
        })
    }

    /// For the output of a native transform, which script cannot reach. `None` once detached.
    pub(crate) fn write_transformed(
        &self,
        global: &JSGlobalObject,
        bytes: &[u8],
    ) -> Option<JSValue> {
        Some(self.sink()?.write_in_place(global, bytes))
    }

    pub(crate) fn memory_cost(&self) -> usize {
        match self.sink() {
            None => 0,
            Some(AttachedSink::FileSink(sink)) => sink_memory_cost(sink),
            Some(AttachedSink::RewriterPipe(sink)) => {
                removable_body_behind_value!(HtmlRewriter, { sink_memory_cost(sink) })
            }
            Some(AttachedSink::HTTPResponseSink(sink)) => {
                removable_body_behind_value!(Serve, { sink_memory_cost(sink) })
            }
            Some(AttachedSink::HTTPSResponseSink(sink)) => {
                removable_body_behind_value!(Serve, { sink_memory_cost(sink) })
            }
            Some(AttachedSink::NetworkSink(sink)) => {
                removable_body_behind_value!(S3Client, { sink_memory_cost(sink) })
            }
            Some(AttachedSink::FetchRequestBodySink(sink)) => {
                removable_body_behind_value!(Fetch, { sink_memory_cost(sink) })
            }
        }
    }

    /// `None`: the destination went away, so `write()` and `flush()` report 0 bytes and the source can stop.
    fn sink_or_throw(&self, global: &JSGlobalObject) -> JsResult<Option<AttachedSink<'_>>> {
        if !self.is_detached.get() || self.destination_closed.get() {
            return Ok(self.sink());
        }
        Err(throw_already_closed(
            global,
            match self.sink {
                AnyControlledSink::FileSink(_) => FileSink::NAME,
                AnyControlledSink::RewriterPipe(_) => RewriterPipe::NAME,
                AnyControlledSink::HTTPResponseSink(_) => HTTPResponseSink::NAME,
                AnyControlledSink::HTTPSResponseSink(_) => HTTPSResponseSink::NAME,
                AnyControlledSink::NetworkSink(_) => NetworkSink::NAME,
                AnyControlledSink::FetchRequestBodySink(_) => FetchRequestBodySink::NAME,
            },
        ))
    }

    /// `end()` and `close()` detach before they run any JS: the close handler can free the sink (`handle_resolve_stream`).
    fn take_sink(&self) -> Option<AttachedSink<'_>> {
        self.sink().inspect(|&sink| self.detach_from(sink))
    }

    fn detach_from(&self, sink: AttachedSink<'_>) {
        self.is_detached.set(true);
        let controller = self.this_value();
        match sink {
            AttachedSink::FileSink(sink) => controller_detached(sink, controller),
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, {
                    controller_detached(sink, controller)
                })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { controller_detached(sink, controller) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { controller_detached(sink, controller) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { controller_detached(sink, controller) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { controller_detached(sink, controller) })
            }
        }
    }

    fn detach_with_reason(&self, global: &JSGlobalObject, reason: Option<JSValue>) -> JsResult<()> {
        let controller = self.this_value();
        if let Some(reason) = reason {
            js::set_fail_reason(controller, reason);
        }
        self.take_sink();
        // A sink whose close re-enters here (FileSink's `on_close` runs inside `close(error)`) detaches before `close` passes the reason, which `failReason` already has.
        let reason = reason
            .or_else(|| js::fail_reason_get_cached(controller))
            .unwrap_or(JSValue::UNDEFINED);
        js::on_close(controller, global, reason, /* sink_closed */ false)
    }

    /// `onClose` closes a direct stream and settles its promise, so it runs even if the sink's own `end` or `close` threw, and the sink's error wins.
    /// A termination from either is returned as it is: nothing is thrown on a VM that is stopping.
    fn detach_and_return<R>(
        &self,
        global: &JSGlobalObject,
        reason: Option<JSValue>,
        result: JsResult<R>,
    ) -> JsResult<R> {
        let Err(error) = result else {
            self.detach_with_reason(global, reason)?;
            return result;
        };
        if global.has_pending_termination_exception() {
            return Err(error);
        }
        let exception = global.take_exception(error);
        if let Err(error) = self.detach_with_reason(global, reason)
            && (matches!(error, JsError::Terminated)
                || !global.clear_exception_except_termination())
        {
            return Err(error);
        }
        Err(global.throw_value(exception))
    }

    pub(crate) fn is_detached(&self) -> bool {
        self.is_detached.get()
    }

    /// `error` is `None` for a clean close, else why the source failed.
    pub(crate) fn close<'a>(
        &self,
        cx: &mut JsScope<'a>,
        error: Option<JsLocal<'a>>,
    ) -> JsResult<()> {
        let Some(sink) = self.take_sink() else {
            return Ok(());
        };
        let global = cx.global();
        let reason = error.map(JsLocal::to_js);
        let result = match sink {
            AttachedSink::FileSink(sink) => close_sink(&*sink.ref_guard(), global, reason),
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, { close_sink(sink, global, reason) })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { close_sink(sink, global, reason) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { close_sink(sink, global, reason) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { close_sink(sink, global, reason) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { close_sink(sink, global, reason) })
            }
        };
        self.detach_and_return(global, reason, pending_exception_or(global, result))
    }

    pub(crate) fn close_with_error<'a>(
        &self,
        cx: &mut JsScope<'a>,
        error: JsLocal<'a>,
    ) -> JsResult<()> {
        self.close(cx, Some(error))
    }

    pub(crate) fn flush(&self, cx: &mut JsScope<'_>, wait: Option<bool>) -> JsResult<JSValue> {
        let Some(sink) = self.sink_or_throw(cx.global())? else {
            return Ok(JSValue::js_number(0.0));
        };
        let cx = &cx.js_thread();
        let wait = wait == Some(true);
        let result = match sink {
            AttachedSink::FileSink(sink) => {
                // Only the Windows writer calls its handler from `flush`.
                let _ref = cfg!(windows).then(|| sink.ref_guard());
                sink.flush_from_js(cx, wait)
            }
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, { sink.flush_from_js(cx, wait) })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.flush_from_js(cx, wait) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.flush_from_js(cx, wait) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { sink.flush_from_js(cx, wait) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { sink.flush_from_js(cx, wait) })
            }
        };
        result.map_err(|error| error.throw(cx.global()))
    }

    pub(crate) fn end(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let Some(sink) = self.take_sink() else {
            return Ok(JSValue::UNDEFINED);
        };
        let cx = &cx.js_thread();
        let result = match sink {
            AttachedSink::FileSink(sink) => sink.ref_guard().end_from_js(cx),
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, { sink.end_from_js(cx) })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { Ok(sink.end_from_js(cx)) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { Ok(sink.end_from_js(cx)) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { sink.end_from_js(cx) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { Ok(sink.end_from_js(cx)) })
            }
        };
        self.detach_and_return(cx.global(), None, pending_exception_or(cx.global(), result))
    }

    pub(crate) fn start(
        &self,
        cx: &mut JsScope<'_>,
        options: &ReadableSinkControllerStartOptions<'_>,
    ) -> JsResult<()> {
        let Some(sink) = self.sink_or_throw(cx.global())? else {
            return Ok(());
        };
        let cx = &cx.js_thread();
        let chunk_size = streams::Start::chunk_size(options.high_water_mark);
        let context = cx.context();
        let result = match sink {
            AttachedSink::FileSink(sink) => {
                let config = streams::Start::file_sink(&options.path, options.fd);
                sink.ref_guard().start(&config, context)
            }
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, { sink.start(chunk_size, context) })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.start(&chunk_size) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.start(&chunk_size) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { sink.start(chunk_size, context) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { sink.start(&chunk_size) })
            }
        };
        result.map_err(|error| error.throw(cx.global()))
    }

    pub(crate) fn start_with_high_water_mark(
        &self,
        cx: &mut JsScope<'_>,
        high_water_mark: f64,
    ) -> JsResult<()> {
        let options = ReadableSinkControllerStartOptions {
            high_water_mark: Some(high_water_mark),
            ..Default::default()
        };
        self.start(cx, &options)
    }

    pub(crate) fn write<'a>(&self, cx: &mut JsScope<'a>, data: SinkChunk<'a>) -> JsResult<JSValue> {
        let Some(sink) = self.sink_or_throw(cx.global())? else {
            return Ok(JSValue::js_number(0.0));
        };
        let result = match sink {
            AttachedSink::FileSink(sink) => write_chunk(&*sink.ref_guard(), cx, data),
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, { write_chunk(sink, cx, data) })
            }
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { write_chunk(sink, cx, data) })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { write_chunk(sink, cx, data) })
            }
            AttachedSink::NetworkSink(sink) => {
                removable_body_behind_value!(S3Client, { write_chunk(sink, cx, data) })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                removable_body_behind_value!(Fetch, { write_chunk(sink, cx, data) })
            }
        };
        result.map_err(|chunk| throw_invalid_chunk(cx.global(), chunk))
    }

    /// `write` for C++: the output of a codec, or the bytes of a JS view.
    pub(crate) fn write_bytes(&self, cx: &mut JsScope<'_>, bytes: &[u8]) -> JsResult<JSValue> {
        let Some(sink) = self.sink_or_throw(cx.global())? else {
            return Ok(JSValue::js_number(0.0));
        };
        if bytes.is_empty() {
            return Ok(JSValue::js_number(0.0));
        }
        let global = cx.global();
        Ok(match sink {
            AttachedSink::RewriterPipe(sink) => {
                removable_body_behind_value!(HtmlRewriter, {
                    write_bytes_to_sink(sink, global, bytes)
                })
            }
            sink => sink.write_in_place(global, bytes),
        })
    }

    /// 2 and 6 must match `sinkPrototype(..)` in `Sink.bind.ts`.
    pub(crate) fn get_sink_id(&self) -> u8 {
        match self.sink {
            AnyControlledSink::FileSink(_) => 2,
            AnyControlledSink::RewriterPipe(_) => 3,
            AnyControlledSink::HTTPResponseSink(_) => 4,
            AnyControlledSink::HTTPSResponseSink(_) => 5,
            AnyControlledSink::NetworkSink(_) => 6,
            AnyControlledSink::FetchRequestBodySink(_) => 7,
        }
    }
}

impl Drop for ReadableSinkController {
    fn drop(&mut self) {
        // Not `take_sink`, which returns the borrow: in the heap's last sweep, detaching can free a `RewriterPipe`.
        let Some(sink) = self.sink() else { return };
        self.detach_from(sink);
        match sink {
            AttachedSink::FileSink(sink) => sink.ref_guard().controller_finalize(),
            AttachedSink::RewriterPipe(_) | AttachedSink::NetworkSink(_) => {}
            AttachedSink::HTTPResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.finalize() })
            }
            AttachedSink::HTTPSResponseSink(sink) => {
                removable_body_behind_value!(Serve, { sink.finalize() })
            }
            AttachedSink::FetchRequestBodySink(sink) => {
                // Borrows only the `Cell`: it can hold the last ref on the tasklet, which owns the sink.
                let task = &sink.task;
                removable_body_behind_value!(Fetch, { drop(task.take()) })
            }
        }
    }
}
