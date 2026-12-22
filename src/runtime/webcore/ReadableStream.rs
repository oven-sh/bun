use core::cell::Cell;
use core::ffi::c_void;
use std::rc::Rc;

use crate::webcore::jsc::SysErrorJsc as _;
use crate::webcore::jsc::bindgen::{JsLocal, JsScope, JsWrapper};
use crate::webcore::jsc::{self as jsc, JSGlobalObject, JSValue, JsResult};
// `bun_jsc` not yet a dep; alias to local shim so `bun_jsc::Strong` etc. resolve.
use crate::webcore::jsc as bun_jsc;
use bun_ptr::{BackRef, RefPtr};
use bun_removable_features::removable_body_behind_value;
use bun_sys as syscall;

use crate::webcore::blob::BodyFacts;
use crate::webcore::blob::parts::PartsStream;
use crate::webcore::sink::ReadableSinkController;
use crate::webcore::streams::{self, SourceHandle};
use crate::webcore::{self, Blob, ByteBlobLoader, ByteStream, FileReader};

#[derive(Copy, Clone)]
pub(crate) struct ReadableStream {
    value: JSValue,
    /// The native source wrapped by the `m_nativePtr` of `value`.
    ptr: SourcePtr,
}

/// Outcome of [`ReadableStream::wire_native_sink`].
pub(crate) enum NativeWireResult {
    /// The sink was installed on the native source; the source will call
    /// `SinkHandle::end` itself when it's done.
    Wired,
    /// Not a native source this sink can use (no `Bytes`/`File` backing, it
    /// already has a sink, or a consumer has started or locked the stream).
    /// Nothing was written. Fall through to the JS-pump path.
    NotNative,
    /// The source was already done or errored. The sink was not left
    /// installed; the caller runs its own end-of-stream handling.
    EndedInline(Option<streams::StreamError>),
}

// ─── ReadableStream::Strong ──────────────────────────────────────────────────

/// A `ReadableStream` handle for [`crate::webcore::body::PendingValue`] and the
/// producers that feed it.
#[derive(Default)]
pub(crate) enum Strong {
    #[default]
    Empty,
    /// GC-roots the stream.
    Held(bun_jsc::Strong),
    /// After [`Self::downgrade`]: the owning wrapper's `m_stream` `WriteBarrier`
    /// roots the stream; observed through a real `JSC::Weak` so readers see
    /// `None` once the stream (and its `Box<NewSource<_>>`) is collected.
    Weak(bun_jsc::Weak<()>),
}

impl Strong {
    fn value(&self) -> Option<JSValue> {
        match self {
            Self::Empty => None,
            Self::Held(s) => Some(s.get()),
            Self::Weak(w) => w.get(),
        }
    }

    pub(crate) fn has(&mut self) -> bool {
        self.value().is_some()
    }

    pub(crate) fn is_disturbed(&self, global: &JSGlobalObject) -> bool {
        if let Some(stream) = self.get() {
            return stream.is_disturbed(global);
        }
        false
    }

    pub(crate) fn init(this: ReadableStream, global: &JSGlobalObject) -> Strong {
        Self::Held(bun_jsc::Strong::create(this.value, global))
    }

    pub(crate) fn set(&mut self, this: ReadableStream, global: &JSGlobalObject) {
        match self {
            Self::Held(s) => s.set(global, this.value),
            Self::Weak(_) | Self::Empty => *self = Self::init(this, global),
        }
    }

    /// Release the GC root while keeping the stream readable via `Weak`. The
    /// owning wrapper's `m_stream` `WriteBarrier` keeps the stream alive from
    /// here.
    pub(crate) fn downgrade(&mut self, global: &JSGlobalObject) {
        if let Self::Held(s) = self {
            *self = Self::Weak(bun_jsc::Weak::create_passive(s.get(), global));
        }
    }

    /// The held stream, re-tagged. Pure: no script, no exception, no trap poll (unlike
    /// [`ReadableStream::from_js`], which converts arbitrary values).
    pub(crate) fn get(&self) -> Option<ReadableStream> {
        self.value().and_then(ReadableStream::from_js_direct)
    }
}

/// What a stream is made from, as far as Bun can see.
#[derive(Default)]
pub(crate) struct Origin {
    pub(crate) files: Option<SourceFiles>,
    /// Whether JavaScript carries the chunks on the way.
    pub(crate) is_pumped: bool,
    /// For each stream on the way that can fail at any time, whether it has: the handlers of an `HTMLRewriter` can, and a file in a
    /// `Blob` may have changed.
    pub(crate) failures: Vec<Rc<Cell<bool>>>,
}

/// What is read from disk for a stream.
#[derive(Clone)]
pub(crate) enum SourceFiles {
    One(NativeRef<FileReader>),
    /// For a `Blob` with files in it.
    Several(Rc<PartsStream>),
}

impl SourceFiles {
    pub(crate) fn contains(&self, file: &webcore::blob::store::File) -> bool {
        use webcore::blob::{is_same_regular_file, stat_file};
        match self {
            Self::One(reader) => (reader.stat_file())
                .is_some_and(|source| is_same_regular_file(&source, stat_file(file))),
            Self::Several(parts) => parts.is_reading(file),
        }
    }

    /// Whether nothing more is read.
    pub(crate) fn is_through(&self) -> bool {
        match self {
            Self::One(reader) => reader.is_through(),
            Self::Several(parts) => parts.is_through(),
        }
    }

    pub(crate) fn size(&self) -> Option<webcore::blob::SizeType> {
        match self {
            Self::One(reader) => {
                (reader.stat_file()).and_then(|stat| webcore::blob::size_of_regular_file(&stat))
            }
            Self::Several(parts) => Some(parts.size()),
        }
    }
}

// ─── extern fns ──────────────────────────────────────────────────────────────

unsafe extern "C" {
    /// C++ writes the two teed-stream JSValues into the out-params; reference
    /// params encode the non-null/aligned precondition so callers need no
    /// `unsafe` block.
    safe fn ReadableStream__tee(
        stream: JSValue,
        global_this: &JSGlobalObject,
        out1: &mut JSValue,
        out2: &mut JSValue,
    ) -> bool;
    /// A held `JSReadableStream`'s tag and native source (`Invalid` if `value` is anything else). Pure.
    safe fn ReadableStreamTag__taggedStream(value: JSValue, ptr: &mut *mut c_void) -> Tag;
    /// The same, whether or not the stream has failed. Pure.
    safe fn ReadableStreamTag__source(value: JSValue, ptr: &mut *mut c_void) -> Tag;
    /// As `taggedStream`, but `JavaScript` for a stream that something has started or locked. Pure.
    safe fn ReadableStreamTag__unstarted(value: JSValue, ptr: &mut *mut c_void) -> Tag;
    /// `possible_readable_stream` is read+overwritten in place; `ptr` is a
    /// stack out-param. Reference params discharge the only preconditions.
    safe fn ReadableStreamTag__tagged(
        global_object: &JSGlobalObject,
        possible_readable_stream: &mut JSValue,
        ptr: &mut *mut c_void,
    ) -> Tag;
    safe fn ReadableStream__is(value: JSValue) -> bool;
    safe fn ReadableStream__isDisturbed(
        possible_readable_stream: JSValue,
        global_object: &JSGlobalObject,
    ) -> bool;
    safe fn ReadableStream__isLocked(
        possible_readable_stream: JSValue,
        global_object: &JSGlobalObject,
    ) -> bool;
    safe fn ReadableStream__bodyFacts(possible_readable_stream: JSValue) -> u8;
    safe fn ReadableStream__setBodyFacts(possible_readable_stream: JSValue, facts: u8);
    safe fn ReadableStream__isClosedUnread(
        possible_readable_stream: JSValue,
        global_object: &JSGlobalObject,
    ) -> bool;
    safe fn ReadableStream__storedError(possible_readable_stream: JSValue) -> JSValue;
    /// The stream that `tee()`, `clone()`, `textStream()` or `pipeThrough()` makes this one from. Empty for any other.
    safe fn ReadableStream__streamBefore(possible_readable_stream: JSValue) -> JSValue;
    safe fn ReadableStream__empty(global: &JSGlobalObject) -> JSValue;
    safe fn ReadableStream__used(global: &JSGlobalObject, consumed: bool) -> JSValue;
    safe fn ReadableStream__errored(global: &JSGlobalObject, reason: JSValue) -> JSValue;
    safe fn ReadableStream__fromDecodedText(global: &JSGlobalObject, string: JSValue) -> JSValue;
    safe fn ReadableStream__textDecodeFrom(global: &JSGlobalObject, source: JSValue) -> JSValue;
    safe fn ReadableStream__markConsumedAsBody(stream: JSValue, global: &JSGlobalObject);
    safe fn ReadableStream__closeConsumedAsBody(stream: JSValue, global: &JSGlobalObject);
    safe fn ReadableStream__tryLockNative(stream: JSValue, global: &JSGlobalObject) -> bool;
    /// BunStreamSource.cpp: queue the adapter's close on the microtask queue.
    safe fn Bun__NativeStreamSourceAdapter__onClose(global: &JSGlobalObject, adapter: JSValue);
    safe fn ZigGlobalObject__createNativeReadableStream(
        global: &JSGlobalObject,
        native_ptr: JSValue,
    ) -> JSValue;
    safe fn ZigGlobalObject__createNativeTextReadableStream(
        global: &JSGlobalObject,
        native_ptr: JSValue,
    ) -> JSValue;
}

impl Origin {
    fn go_back(&mut self, stream: &ReadableStream) {
        // Pipes can form a ring. `met` moves up to the current stream after 1, 2, 4, 8... steps, so a ring of any length leads back to it.
        let mut met = stream.value;
        let (mut steps, mut steps_to_move) = (0usize, 1usize);
        let mut before = self.go_back_in_native(stream);
        while let Some(stream) = before {
            self.is_pumped = true;
            if stream.value == met {
                return;
            }
            steps += 1;
            if steps == steps_to_move {
                met = stream.value;
                (steps, steps_to_move) = (0, steps_to_move * 2);
            }
            before = self.go_back_in_native(&stream);
        }
    }

    /// Returns the stream before `stream`, or before the rewriter that makes it.
    fn go_back_in_native(&mut self, stream: &ReadableStream) -> Option<ReadableStream> {
        let source = stream.source();
        let mut handle = match source.get() {
            Source::File(reader) => {
                self.files = Some(SourceFiles::One(reader.ref_guard()));
                return None;
            }
            Source::Bytes(bytes) => self.go_back_in_bytes(bytes),
            Source::JavaScript => {
                // One that has failed has no native source any more.
                if !ReadableStream__storedError(stream.value).is_empty() {
                    self.failures.push(Rc::new(Cell::new(true)));
                }
                SourceHandle::None
            }
            _ => SourceHandle::None,
        };
        loop {
            handle = match handle {
                SourceHandle::FileReader(reader) => {
                    self.files = Some(SourceFiles::One(reader.ref_guard()));
                    return None;
                }
                SourceHandle::Parts(parts) => {
                    self.files = parts.ref_guard().map(SourceFiles::Several);
                    return None;
                }
                SourceHandle::ByteStream(bytes) => self.go_back_in_bytes(&bytes),
                SourceHandle::HTMLRewriter(pipe) => {
                    removable_body_behind_value!(HtmlRewriter, { pipe.input_source() })
                }
                SourceHandle::JSController(controller) => {
                    return ReadableSinkController::stream(controller);
                }
                _ => break,
            };
        }
        let before = ReadableStream__streamBefore(stream.value);
        match before.is_empty() {
            true => None,
            false => ReadableStream::from_js_direct(before),
        }
    }

    fn go_back_in_bytes(&mut self, bytes: &NewSource<ByteStream>) -> SourceHandle {
        let producer = bytes.producer.get();
        // One that has failed has no producer any more.
        if bytes.has_failed()
            || matches!(
                producer,
                SourceHandle::HTMLRewriter(_) | SourceHandle::Parts(_)
            )
        {
            self.failures.push(bytes.watch_for_failure());
        }
        producer
    }
}

// ─── ReadableStream methods ──────────────────────────────────────────────────
impl ReadableStream {
    pub(crate) fn tee(
        &self,
        global_this: &JSGlobalObject,
    ) -> JsResult<Option<(ReadableStream, ReadableStream)>> {
        let mut out1 = JSValue::ZERO;
        let mut out2 = JSValue::ZERO;
        let ok = bun_jsc::from_js_host_call_generic(global_this, || {
            ReadableStream__tee(self.value, global_this, &mut out1, &mut out2)
        })?;
        if !ok {
            return Ok(None);
        }
        let (Some(out_stream1), Some(out_stream2)) = (
            ReadableStream::from_js_direct(out1),
            ReadableStream::from_js_direct(out2),
        ) else {
            return Ok(None);
        };
        Ok(Some((out_stream1, out_stream2)))
    }

    /// This stream, tagged for a consumer that reads the native source itself. `JavaScript` if the stream was started or locked: its queue may hold chunks.
    fn tag_if_unstarted(&self) -> Option<ReadableStream> {
        let mut ptr = core::ptr::null_mut();
        let tag = ReadableStreamTag__unstarted(self.value, &mut ptr);
        Self::from_tag(tag, self.value, ptr)
    }

    /// For a producer that stops, also if the stream has failed.
    pub(crate) fn clear_producer(&self) {
        let mut ptr = core::ptr::null_mut();
        let tag = ReadableStreamTag__source(self.value, &mut ptr);
        if let Some(stream) = Self::from_tag(tag, self.value, ptr)
            && let Some(bytes) = stream.source().bytes()
        {
            bytes.producer.set(streams::SourceHandle::None);
        }
    }

    /// An unread stream of a file ends at the size that somebody has asked for. This lets it end where the file does now, or the slice, for
    /// what copies it: a file that has grown would be cut off without an error.
    pub(crate) fn extend_to_end_of_file(&self) {
        let Some(stream) = self.tag_if_unstarted() else {
            return;
        };
        let source = stream.source();
        let Source::File(reader) = source.get() else {
            return;
        };
        let (Some(end), webcore::file_reader::Lazy::Blob(store)) =
            (reader.max_size.get(), reader.lazy.get())
        else {
            return;
        };
        let blob = Blob::init_with_store(store.clone());
        if reader.is_file_slice {
            let size = reader.max_size_of_pipe;
            blob.offset
                .set(reader.start_offset.unwrap_or(0) as webcore::blob::SizeType);
            blob.size.set(size.map_or(webcore::blob::MAX_SIZE, |size| {
                size as webcore::blob::SizeType
            }));
            blob.is_file_slice.set(true);
        }
        match webcore::blob::size_on_disk(&blob) {
            // What is written to the file from now on can be made of this stream, so also a slice without an end of its own has one.
            Some(size) if size > 0 || !reader.is_file_slice => {
                reader.max_size.set(Some(end.max(size as usize)));
            }
            // Files in /proc always say 0.
            _ if reader.is_file_slice => reader.max_size.set(reader.max_size_of_pipe),
            _ => {}
        }
    }

    /// Goes back through `HTMLRewriter`, `tee()`, `clone()`, `textStream()` and `pipeThrough()`.
    pub(crate) fn origin(&self) -> Origin {
        let mut origin = Origin::default();
        origin.go_back(self);
        origin
    }

    /// The error of a stream that has failed before anybody has read it.
    pub(crate) fn error_if_failed(&self, global: &JSGlobalObject) -> Option<JSValue> {
        match self.source().get() {
            Source::Bytes(bytes) => bytes.pending_error_to_js(global),
            Source::JavaScript => {
                Some(ReadableStream__storedError(self.value)).filter(|error| !error.is_empty())
            }
            _ => None,
        }
    }

    /// The error of an unread stream of a `Blob` with files in it, one of which has changed.
    pub(crate) fn error_if_files_changed(&self, global: &JSGlobalObject) -> Option<JSValue> {
        use webcore::blob::parts::{check_files, error_to_js};
        let stream = self.tag_if_unstarted()?;
        let source = stream.source();
        let webcore::streams::SourceHandle::Parts(parts) = source.bytes()?.producer.get() else {
            return None;
        };
        let err = check_files(&parts.blob()).err()?;
        Some(error_to_js(err, global))
    }

    /// Lift the whole payload out of an unread stream. On success the stream is spent (closed, disturbed, locked).
    pub(crate) fn to_any_blob(
        &mut self,
        global_this: &JSGlobalObject,
    ) -> Option<webcore::blob::Any> {
        let mut blob = match self.tag_if_unstarted()?.source().get() {
            Source::Blob(blobby) => blobby.to_any_blob()?,
            Source::File(blobby) => {
                let webcore::file_reader::Lazy::Blob(store) = blobby.lazy.get() else {
                    return None;
                };
                let blob = Blob::init_with_store(store.clone());
                // The window `from_blob_copy_ref` moved onto the reader.
                if let Some(offset) = blobby.start_offset {
                    blob.offset.set(offset as webcore::blob::SizeType);
                }
                // Of a whole file it is the size that somebody asked for: see `part_of_file`.
                if let Some(size) = blobby.max_size_of_pipe {
                    blob.size.set(size as webcore::blob::SizeType);
                }
                blob.is_file_slice.set(blobby.is_file_slice);
                if let Some(end) = blobby.max_size.get()
                    && blobby.is_file_slice
                    && blobby.max_size_of_pipe != Some(end)
                {
                    blob.asked_size.set(end as webcore::blob::SizeType);
                    blob.ends_like_stream.set(true);
                }
                // A file that has grown still ends where the stream would have. Stdin is read on from where it is, which no slice is.
                if let Some(end) = blobby.max_size.get()
                    && !blobby.is_file_slice
                    && webcore::blob::size_on_disk(&blob)
                        .is_some_and(|size| size > end as webcore::blob::SizeType)
                    && !webcore::file_reader::is_stdin(store.data.as_file())
                {
                    blob.is_file_slice.set(true);
                    blob.ends_like_stream.set(true);
                    blob.size.set(end as webcore::blob::SizeType);
                }
                // it should be lazy, file shouldn't have opened yet.
                debug_assert!(blobby.flow.get() == webcore::file_reader::Flow::NotStarted);
                webcore::blob::Any::Blob(blob)
            }
            Source::Bytes(bytes) => {
                // If we've received the complete body by the time this function is called
                // we can avoid streaming it and convert it to a Blob
                bytes.take_parts().or_else(|| bytes.to_any_blob())?
            }
            // Closed before anything read from it: the same store-less empty Blob `new Blob([])` gives.
            Source::JavaScript if ReadableStream__isClosedUnread(self.value, global_this) => {
                webcore::blob::Any::Blob(Blob::default())
            }
            Source::JavaScript => return None,
        };
        blob.set_facts(self.body_facts());

        self.done();
        ReadableStream__closeConsumedAsBody(self.value, global_this);
        Some(blob)
    }

    pub(crate) fn done(&self) {
        // done is called when we are done consuming the stream
        // this will resolve any pending promises to done: true
        match self.source().get() {
            Source::Blob(source) => source.cancel(),
            Source::File(source) => source.cancel(),
            Source::Bytes(source) => source.cancel(),
            _ => {}
        }
    }

    /// Cancel the stream (an `AbortError` reason) and mark its native source done. The source's own
    /// cancel failure is the cancel promise's (handled) rejection; `Err` is anything thrown synchronously.
    pub(crate) fn cancel(&self, global_this: &JSGlobalObject) -> JsResult<()> {
        let result = bun_jsc::cpp::ReadableStream__cancel(self.value, global_this);
        self.done();
        result
    }

    /// Cancel the stream and forward `reason` verbatim to the underlying source's
    /// cancel algorithm (the spec's ReadableStreamCancel). Unlike `cancel()`,
    /// this does not synthesize a DOMException — fetch() uses it to surface
    /// `AbortSignal.reason` to the request body's cancel callback.
    pub(crate) fn cancel_with_reason(
        &self,
        global_this: &JSGlobalObject,
        reason: JSValue,
    ) -> JsResult<()> {
        let result =
            bun_jsc::cpp::ReadableStream__cancelWithReason(self.value, global_this, reason);
        self.done();
        result
    }

    pub(crate) fn abort(&self, global_this: &JSGlobalObject) -> JsResult<()> {
        // for now we are just calling cancel should be fine
        self.cancel(global_this)
    }

    /// Like [`Self::cancel`] but pending reads reject with `reason` instead of resolving `{done: true}`.
    pub(crate) fn error(&self, global_this: &JSGlobalObject, reason: JSValue) -> JsResult<()> {
        let result = bun_jsc::cpp::ReadableStream__error(self.value, global_this, reason);
        match self.source().get() {
            Source::Bytes(bytes) => bytes.error_native_consumer(reason),
            Source::File(file) => file.error_native_consumer(reason),
            _ => {}
        }
        self.done();
        result
    }

    /// What the body this stream was made from knew about its bytes.
    pub(crate) fn body_facts(&self) -> BodyFacts {
        BodyFacts::from_bits_truncate(ReadableStream__bodyFacts(self.value))
    }

    /// For a stream that Bun just made out of a body or a Blob.
    pub(crate) fn set_body_facts(stream: JSValue, facts: BodyFacts) {
        ReadableStream__setBodyFacts(stream, (facts | BodyFacts::NATIVE_STREAM).bits());
    }

    /// A Body consumer owns this stream now; it stays disturbed and locked (the spec reader is never released).
    pub(crate) fn mark_consumed_as_body(&self, global_object: &JSGlobalObject) {
        ReadableStream__markConsumedAsBody(self.value, global_object);
    }

    /// Locks the stream for a native consumer about to attach to its source. Returns `false`, changing nothing, if it was started or locked.
    pub(crate) fn try_lock_native(&self, global_object: &JSGlobalObject) -> bool {
        ReadableStream__tryLockNative(self.value, global_object)
    }

    /// Wire `sink` directly to this stream's native `ByteStream`/`FileReader`
    /// source, skipping the JS pump. `set_source` is called with the matching
    /// [`SourceHandle`](streams::SourceHandle) before the source is driven;
    /// the source's `sinkOwner` slot is pointed at `owner_cell` (`owner`
    /// belongs to the producer side). See [`NativeWireResult`] for caller
    /// obligations.
    pub(crate) fn wire_native_sink(
        &self,
        global: &JSGlobalObject,
        sink: webcore::SinkHandle,
        owner_cell: JSValue,
        set_source: impl FnOnce(streams::SourceHandle),
    ) -> NativeWireResult {
        use streams::{SourceHandle, Start, StreamError, StreamResult, Writable};

        if let Source::Bytes(byte_stream) = self.source().get() {
            if byte_stream.sink.get().is_none() {
                if !self.try_lock_native(global) {
                    return NativeWireResult::NotNative;
                }
                set_source(SourceHandle::ByteStream(BackRef::new(byte_stream)));
                byte_stream.set_sink_owner(owner_cell);
                byte_stream.sink.set(sink);
                byte_stream.sink_paused.set(false);
                byte_stream.signal_consumer_attached();

                if let Some(err) = byte_stream.take_pending_error() {
                    byte_stream.detach_sink(Some(&err));
                    return NativeWireResult::EndedInline(Some(err));
                }

                let buffered = byte_stream.take_buffer();
                let had_last = byte_stream.has_received_last_chunk.get();
                if !buffered.is_empty() {
                    let chunk = if had_last {
                        StreamResult::OwnedAndDone(buffered)
                    } else {
                        StreamResult::Owned(buffered)
                    };
                    match sink.write(&chunk) {
                        Writable::Backpressure(_) => byte_stream.sink_paused.set(true),
                        Writable::Done | Writable::Err(_) => {
                            byte_stream.detach_sink(None);
                            return NativeWireResult::EndedInline(None);
                        }
                        _ => {}
                    }
                }
                if had_last {
                    byte_stream.detach_sink(None);
                    return NativeWireResult::EndedInline(None);
                }
                // Wake the producer after the older bytes are in the sink;
                // any synchronous output routes through `on_data`.
                if !byte_stream.sink_paused.get() {
                    byte_stream.signal_drained();
                }
                return NativeWireResult::Wired;
            }
        }

        if let Source::File(file_reader) = self.source().get() {
            if !file_reader.done.get() && file_reader.sink.get().is_none() {
                if !self.try_lock_native(global) {
                    return NativeWireResult::NotNative;
                }
                match file_reader.start_for_sink(global) {
                    Some(Start::Err(e)) => {
                        use bun_sys_jsc::SystemErrorJsc;
                        let err_js = e.to_system_error().to_error_instance(global);
                        err_js.ensure_still_alive();
                        let err =
                            StreamError::JSValue(jsc::strong::Optional::create(err_js, global));
                        file_reader.end_locked_stream(Some(&err));
                        return NativeWireResult::EndedInline(Some(err));
                    }
                    Some(Start::OwnedAndDone(bytes)) => {
                        let _ = sink.write(&StreamResult::OwnedAndDone(bytes));
                        file_reader.end_locked_stream(None);
                        return NativeWireResult::EndedInline(None);
                    }
                    Some(_) | None => {}
                }
                set_source(SourceHandle::FileReader(BackRef::new(file_reader)));
                file_reader.set_sink_owner(owner_cell);
                file_reader.sink.set(sink);
                file_reader.sink_paused.set(true);
                file_reader.pull_into_sink();
                return NativeWireResult::Wired;
            }
        }

        NativeWireResult::NotNative
    }

    pub(crate) fn is_disturbed(&self, global_object: &JSGlobalObject) -> bool {
        ReadableStream__isDisturbed(self.value, global_object)
    }

    pub(crate) fn is_locked(&self, global_object: &JSGlobalObject) -> bool {
        // SAFETY: FFI call; value is a valid ReadableStream JSValue.
        ReadableStream__isLocked(self.value, global_object)
    }

    /// A pure `dynamicDowncast<JSReadableStream>` type test: no tagging, no conversion.
    pub(crate) fn is_readable_stream(value: JSValue) -> bool {
        ReadableStream__is(value)
    }

    /// As [`from_js`](Self::from_js), but only matches a value that already is a `ReadableStream`
    /// (no async-iterable conversion): pure — no script, no exception, no trap poll.
    pub(crate) fn from_js_direct(value: JSValue) -> Option<ReadableStream> {
        let mut ptr = core::ptr::null_mut();
        let tag = ReadableStreamTag__taggedStream(value, &mut ptr);
        Self::from_tag(tag, value, ptr)
    }

    fn from_tag(tag: Tag, value: JSValue, ptr: *mut c_void) -> Option<ReadableStream> {
        let ptr = match tag {
            Tag::Invalid => return None,
            Tag::JavaScript => SourcePtr::JavaScript,
            Tag::Blob => SourcePtr::Blob(ptr.cast()),
            Tag::File => SourcePtr::File(ptr.cast()),
            Tag::Bytes => SourcePtr::Bytes(ptr.cast()),
        };
        Some(ReadableStream { value, ptr })
    }

    pub(crate) fn from_byte_stream(
        global: &JSGlobalObject,
        source: &jsc::WrapperGuard<'_, NewSource<ByteStream>>,
        text_mode: bool,
    ) -> JsResult<ReadableStream> {
        Ok(ReadableStream {
            value: if text_mode {
                Self::from_native_text(global, source.to_js())?
            } else {
                Self::from_native(global, source.to_js())?
            },
            ptr: SourcePtr::Bytes(source.as_ptr()),
        })
    }

    pub(crate) fn value(&self) -> JSValue {
        self.value
    }

    pub(crate) fn source(&self) -> SourceGuard<'_> {
        // SAFETY: `value` is on the stack and roots the wrapper in its `m_nativePtr`, which is set once.
        // That wrapper owns a ref on the source.
        let source = unsafe {
            match self.ptr {
                SourcePtr::JavaScript => Source::JavaScript,
                SourcePtr::Blob(ptr) => Source::Blob(&*ptr),
                SourcePtr::File(ptr) => Source::File(&*ptr),
                SourcePtr::Bytes(ptr) => Source::Bytes(&*ptr),
            }
        };
        SourceGuard {
            source,
            _stream: jsc::EnsureStillAlive(self.value),
        }
    }

    pub(crate) fn from_js(
        mut value: JSValue,
        global_this: &JSGlobalObject,
    ) -> JsResult<Option<ReadableStream>> {
        value.ensure_still_alive();
        let mut ptr = core::ptr::null_mut();

        let tag = bun_jsc::from_js_host_call_generic(global_this, || {
            ReadableStreamTag__tagged(global_this, &mut value, &mut ptr)
        })?;
        Ok(Self::from_tag(tag, value, ptr))
    }

    pub(crate) fn from_native(global_this: &JSGlobalObject, native: JSValue) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            ZigGlobalObject__createNativeReadableStream(global_this, native)
        })
    }

    /// Same as [`from_native`] but the native source adapter UTF-8-decodes each
    /// chunk to a string before enqueue (Body.textStream()).
    pub(crate) fn from_native_text(
        global_this: &JSGlobalObject,
        native: JSValue,
    ) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            ZigGlobalObject__createNativeTextReadableStream(global_this, native)
        })
    }

    /// A closed stream with `string` (a JS string) as its only chunk. An empty
    /// string produces an empty closed stream.
    pub(crate) fn from_decoded_text(
        global_this: &JSGlobalObject,
        string: JSValue,
    ) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            ReadableStream__fromDecodedText(global_this, string)
        })
    }

    /// Locks a default reader on `source` and returns a stream that
    /// UTF-8-decodes each chunk from it to a string.
    pub(crate) fn text_decode_from(
        global_this: &JSGlobalObject,
        source: JSValue,
    ) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            ReadableStream__textDecodeFrom(global_this, source)
        })
    }

    pub(crate) fn from_owned_slice(
        cx: &bun_jsc::JsThread<'_>,
        bytes: impl Into<Vec<u8>>,
        recommended_chunk_size: webcore::blob::SizeType,
    ) -> JsResult<JSValue> {
        let blob = Blob::init(bytes.into());
        Self::from_blob_copy_ref(cx, &blob, recommended_chunk_size)
    }

    pub(crate) fn from_blob_copy_ref(
        cx: &bun_jsc::JsThread<'_>,
        blob: &Blob,
        recommended_chunk_size: webcore::blob::SizeType,
    ) -> JsResult<JSValue> {
        let Some(store) = blob.store.get() else {
            return ReadableStream::empty(cx.global());
        };
        let stream = match &store.data {
            webcore::blob::store::Data::Bytes(_) => {
                let reader = NewSource::new(
                    cx.global(),
                    ByteBlobLoader::new(blob, recommended_chunk_size),
                );
                NewSource::into_readable_stream(reader, cx)
            }
            webcore::blob::store::Data::File(_) => {
                let (offset, _) = webcore::blob::part_of_file(blob);
                let limit = |size: webcore::blob::SizeType| {
                    (size != webcore::blob::MAX_SIZE).then_some(size as usize)
                };
                let reader = NewSource::new(
                    cx.global(),
                    FileReader {
                        event_loop: core::cell::Cell::new(jsc::EventLoopHandle::init(
                            cx.vm().event_loop_ptr(),
                        )),
                        start_offset: Some(offset as usize),
                        max_size: Cell::new(limit(webcore::blob::part_of_stream(blob))),
                        max_size_of_pipe: limit(webcore::blob::part_of_pipe(blob)),
                        is_file_slice: webcore::blob::is_slice_of_its_own(blob),
                        was_empty: Cell::new(webcore::blob::was_empty(blob)),
                        lazy: bun_jsc::JsCell::new(webcore::file_reader::Lazy::Blob(store.clone())),
                        ..Default::default()
                    },
                );
                NewSource::into_readable_stream(reader, cx)
            }
            webcore::blob::store::Data::S3(s3) => {
                let credentials = s3.get_credentials();
                let path = s3.path();
                crate::webcore::s3::client::readable_stream(
                    credentials,
                    path,
                    blob.offset.get() as usize,
                    if blob.size.get() != webcore::blob::MAX_SIZE {
                        Some(blob.size.get() as usize)
                    } else {
                        None
                    },
                    s3.request_payer,
                    cx,
                )
            }
            webcore::blob::store::Data::Parts(_) => {
                removable_body_behind_value!(Bodies, { webcore::blob::parts::stream(blob, cx) })
            }
        }?;
        Self::set_body_facts(stream, blob.body_facts.get());
        Ok(stream)
    }

    pub(crate) fn from_pipe(
        cx: &bun_jsc::JsThread<'_>,
        buffered_reader: &bun_io::BufferedReader,
    ) -> JsResult<JSValue> {
        let source = NewSource::new(
            cx.global(),
            FileReader {
                event_loop: core::cell::Cell::new(jsc::EventLoopHandle::init(
                    cx.vm().event_loop_ptr(),
                )),
                ..Default::default()
            },
        );
        source.set_reader_owner();
        source.context.reader.from(buffered_reader);

        let source = NewSource::wrap(source, cx);
        let stream = ReadableStream::from_native(cx.global(), source.to_js())?;

        // The transferred poll's owner now points into this box; root the
        // wrapper before JS can GC it. `on_start` skips a second ref via the
        // same `io_ref`; `on_reader_done` releases.
        if !source.context.reader.is_done() {
            source.io_ref.set(Some(source.ref_guard()));
        }

        Ok(stream)
    }

    /// A stream that delivers `bytes`, then errors with `err`.
    pub(crate) fn from_bytes_then_error(
        cx: &bun_jsc::JsThread<'_>,
        bytes: Vec<u8>,
        err: syscall::Error,
    ) -> JsResult<JSValue> {
        let source = NewSource::new(
            cx.global(),
            FileReader {
                event_loop: core::cell::Cell::new(jsc::EventLoopHandle::init(
                    cx.vm().event_loop_ptr(),
                )),
                buffered: Cell::new(bytes),
                read_error: Cell::new(Some(err)),
                // The reader never starts: a sink attached later ends with the error.
                done: Cell::new(true),
                ..Default::default()
            },
        );
        NewSource::into_readable_stream(source, cx)
    }

    pub(crate) fn empty(global_this: &JSGlobalObject) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            // SAFETY: FFI call into JSC bindings; global_this is a valid &JSGlobalObject.
            ReadableStream__empty(global_this)
        })
    }

    /// A locked stand-in for the stream of a body that was read to its end: closed and disturbed.
    pub(crate) fn used(global_this: &JSGlobalObject) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            // SAFETY: FFI call into JSC bindings; global_this is a valid &JSGlobalObject.
            ReadableStream__used(global_this, true)
        })
    }

    /// A locked stand-in for the stream of a body a consumer is still reading: it stays readable.
    pub(crate) fn in_use(global_this: &JSGlobalObject) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || ReadableStream__used(global_this, false))
    }

    /// A stream already in the `errored` state, so every read rejects with
    /// `reason` instead of closing cleanly.
    pub(crate) fn errored(global_this: &JSGlobalObject, reason: JSValue) -> JsResult<JSValue> {
        bun_jsc::from_js_host_call(global_this, || {
            // SAFETY: FFI call into JSC bindings; global_this is a valid &JSGlobalObject.
            ReadableStream__errored(global_this, reason)
        })
    }
}

pub(crate) fn is_locked_value(value: JSValue, global_object: &JSGlobalObject) -> bool {
    ReadableStream__isLocked(value, global_object)
}

// ─── Tag / Source ────────────────────────────────────────────────────────────

#[repr(i32)]
#[derive(Copy, Clone, Eq, PartialEq)]
enum Tag {
    Invalid = -1,

    /// ReadableStreamDefaultController or ReadableByteStreamController
    JavaScript = 0,

    /// ReadableByteStreamController
    /// but with a BlobLoader
    /// we can skip the BlobLoader and just use the underlying Blob
    Blob = 1,

    /// ReadableByteStreamController
    /// but with a FileLoader
    /// we can skip the FileLoader and just use the underlying File
    File = 2,

    Bytes = 4,
}

// `ReadableStreamTag__tagged` (C++ `webcore/ReadableStream.cpp:387`) returns
// raw `int32_t`; the extern decl above types it as `Tag`, so an out-of-range
// value would be immediate UB. Lock the discriminant width and every variant
// value so a C++-side addition that Rust hasn't mirrored fails the build here
// instead of materialising an invalid enum.
bun_core::assert_ffi_discr!(
    Tag, i32;
    Invalid = -1, JavaScript = 0, Blob = 1, File = 2, Bytes = 4,
);

/// Keeps the stream alive. The stream roots the wrapper that owns a ref on the source.
pub(crate) struct SourceGuard<'a> {
    source: Source<'a>,
    _stream: jsc::EnsureStillAlive,
}

impl SourceGuard<'_> {
    pub(crate) fn get(&self) -> Source<'_> {
        self.source
    }

    #[inline]
    pub(crate) fn bytes(&self) -> Option<&NewSource<ByteStream>> {
        match self.source {
            Source::Bytes(bytes) => Some(bytes),
            _ => None,
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) enum Source<'a> {
    /// ReadableStreamDefaultController or ReadableByteStreamController
    JavaScript,
    /// ReadableByteStreamController
    /// but with a BlobLoader
    /// we can skip the BlobLoader and just use the underlying Blob
    Blob(&'a NewSource<ByteBlobLoader>),
    /// ReadableByteStreamController
    /// but with a FileLoader
    /// we can skip the FileLoader and just use the underlying File
    File(&'a NewSource<FileReader>),
    Bytes(&'a NewSource<ByteStream>),
}

#[derive(Copy, Clone)]
enum SourcePtr {
    JavaScript,
    Blob(*const NewSource<ByteBlobLoader>),
    File(*const NewSource<FileReader>),
    Bytes(*const NewSource<ByteStream>),
}

// ─── NewSource ───────────────────────────────────────────────────────────────
//
// Each `Context` type implements the `SourceContext` trait; `NewSource<C>` is
// the generic struct over it.

/// Per-context configuration and callbacks for `NewSource<C>`.
pub trait SourceContext: Sized {
    // ─── codegen accessors (`ReadableStream.bind.ts`) ───────────
    // Each context binds its per-type codegen module via `source_context_codegen!`.
    /// `js_${NAME}InternalReadableStreamSource::wrap`
    fn js_wrap(
        source: RefPtr<NewSource<Self>>,
        global: &JSGlobalObject,
    ) -> jsc::WrapperGuard<'_, NewSource<Self>>;
    /// `js_${NAME}InternalReadableStreamSource::pending_promise_set_cached`
    fn js_pending_promise_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue);
    /// `js_${NAME}InternalReadableStreamSource::close_adapter_set_cached`
    fn js_close_adapter_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue);
    /// `js_${NAME}InternalReadableStreamSource::close_adapter_get_cached`
    fn js_close_adapter_get_cached(this: JSValue) -> Option<JSValue>;
    /// `js_${NAME}InternalReadableStreamSource::owner_set_cached`
    fn js_owner_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue);
    /// `js_${NAME}InternalReadableStreamSource::sink_owner_set_cached`
    fn js_sink_owner_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue);

    fn on_start(self: &NewSource<Self>) -> streams::Start;
    fn on_pull<'a>(self: &'a NewSource<Self>, buf: &mut [u8], view: JSValue)
    -> streams::Result<'a>;
    fn on_cancel(self: &NewSource<Self>);
    /// Called from `Drop for NewSource`.
    fn deinit_fn(&self) {}

    /// The JS wrapper was collected while native refs remain. Runs inside a GC
    /// sweep: no JS. `ByteStream` tells its producer nobody can read it now.
    /// `FileReader` releases its across-read ref.
    fn wrapper_finalized(self: &NewSource<Self>) {}

    /// `setRefUnrefFn` — default no-op.
    fn set_ref_unref(&self, _enable: bool) {}

    /// `drainInternalBuffer` — default returns empty.
    fn drain_internal_buffer(self: &NewSource<Self>) -> Vec<u8> {
        Vec::<u8>::default()
    }

    /// `memoryCostFn` — default returns 0.
    fn memory_cost_fn(&self) -> usize {
        0
    }

    /// `toBufferedValue` — default throws "not implemented".
    fn to_buffered_value(
        self: &NewSource<Self>,
        cx: &bun_jsc::JsThread<'_>,
        _action: streams::BufferActionTag,
    ) -> JsResult<JSValue> {
        Err(cx.global().throw_todo(b"This is not implemented yet"))
    }
}

#[derive(bun_ptr::CellRefCounted)]
pub struct NewSource<C: SourceContext> {
    pub context: C,
    pub cancelled: Cell<bool>,
    /// The JS wrapper owns one ref. Every other ref is a [`NativeRef`].
    ref_count: Cell<u32>,
    /// Upstream producer to notify on cancel/drain/consumer-attach. Replaces
    /// the per-signal fn-ptr + ctx-ptr pairs with one typed handle.
    pub producer: Cell<streams::SourceHandle>,
    /// Reassigned in `start()`.
    pub global_this: Cell<jsc::GlobalRef>,
    /// The `JS{Blob,Bytes,File}InternalReadableStreamSource` wrapper: weak from [`Self::wrap`], strong while a [`NativeRef`] roots it.
    pub this_jsvalue: jsc::JsRef,
    /// The producer's native ref does not root the wrapper ([`Self::unroot_wrapper`]).
    pub wrapper_unrooted: Cell<bool>,
    pub is_closed: Cell<bool>,
    /// The context of the script that started reading ([`Self::start`]). The stream's
    /// end is not reported to a `Bun.ModuleGraph` that was disposed meanwhile: closing the JS
    /// stream settles every read its script is waiting on.
    pub reader_context: Cell<Option<jsc::ContextId>>,
    /// Armed while this is the source of a stream script of a `Bun.ModuleGraph` was given: what it
    /// reads from (a file, a child's pipe nobody is reading) is closed with that graph. The same
    /// for a test file under `bun test --isolate`: a read that never ends would keep its buffer,
    /// and with it the file's whole realm, for the rest of the run.
    pub abort_handle: jsc::AbortHandleOf<Self>,
}

jsc::impl_abort_handle_owner!(
    [C: SourceContext] NewSource<C>,
    abort_handle,
    |this, _cause| {
        // SAFETY: trait contract — `this` is live.
        let wrapper = unsafe { &(*this).this_jsvalue };
        // The wrapper owns `this` and roots its peers, and nothing on the stack roots it when a context stops.
        let keep_alive = wrapper.try_get().map(jsc::EnsureStillAlive);
        // Collected and not swept yet: so are those peers, and the finalizer releases this.
        if keep_alive.is_none() && !wrapper.is_finalized() {
            return;
        }
        // SAFETY: as above; `wrapper` is not used again.
        unsafe { (*this).cancel() }
    }
);

impl<C: SourceContext> NewSource<C> {
    pub(crate) fn new(global: &JSGlobalObject, context: C) -> RefPtr<Self> {
        RefPtr::new(Self {
            context,
            cancelled: Cell::new(false),
            ref_count: Cell::new(1),
            producer: Cell::new(streams::SourceHandle::None),
            global_this: Cell::new(global.into()),
            this_jsvalue: jsc::JsRef::empty(),
            wrapper_unrooted: Cell::new(false),
            is_closed: Cell::new(false),
            reader_context: Cell::new(None),
            abort_handle: jsc::AbortHandle::for_owner::<Self>(),
        })
    }
}

/// Binds the `SourceContext::js_*` accessors to the codegen'd
/// `js_${Name}InternalReadableStreamSource` module (`Blob`, `File`, `Bytes`).
///
/// Invoke *inside* an `impl SourceContext for Foo { ... }` block.
#[macro_export]
macro_rules! source_context_codegen {
    ($gen:ident) => {
        #[inline]
        fn js_wrap(
            source: ::bun_ptr::RefPtr<$crate::webcore::readable_stream::NewSource<Self>>,
            global: &$crate::webcore::jsc::JSGlobalObject,
        ) -> ::bun_jsc::WrapperGuard<'_, $crate::webcore::readable_stream::NewSource<Self>> {
            let source = $crate::generated_bindgen::readable_stream::$gen::wrap(source, global);
            source.set_js_ref_weak();
            source
        }
        #[inline]
        fn js_pending_promise_set_cached(
            this: $crate::webcore::jsc::JSValue,
            global: &$crate::webcore::jsc::JSGlobalObject,
            value: $crate::webcore::jsc::JSValue,
        ) {
            $crate::generated_bindgen::readable_stream::$gen::pending_promise_set_cached(
                this, global, value,
            )
        }
        #[inline]
        fn js_close_adapter_set_cached(
            this: $crate::webcore::jsc::JSValue,
            global: &$crate::webcore::jsc::JSGlobalObject,
            value: $crate::webcore::jsc::JSValue,
        ) {
            $crate::generated_bindgen::readable_stream::$gen::close_adapter_set_cached(
                this, global, value,
            )
        }
        #[inline]
        fn js_close_adapter_get_cached(
            this: $crate::webcore::jsc::JSValue,
        ) -> Option<$crate::webcore::jsc::JSValue> {
            $crate::generated_bindgen::readable_stream::$gen::close_adapter_get_cached(this)
        }
        #[inline]
        fn js_owner_set_cached(
            this: $crate::webcore::jsc::JSValue,
            global: &$crate::webcore::jsc::JSGlobalObject,
            value: $crate::webcore::jsc::JSValue,
        ) {
            $crate::generated_bindgen::readable_stream::$gen::owner_set_cached(this, global, value)
        }
        #[inline]
        fn js_sink_owner_set_cached(
            this: $crate::webcore::jsc::JSValue,
            global: &$crate::webcore::jsc::JSGlobalObject,
            value: $crate::webcore::jsc::JSValue,
        ) {
            $crate::generated_bindgen::readable_stream::$gen::sink_owner_set_cached(
                this, global, value,
            )
        }
    };
}

/// A ref other than the wrapper's. Roots the wrapper (unless `wrapper_unrooted`), which roots `producer` and the sink.
pub(crate) struct NativeRef<C: SourceContext>(RefPtr<NewSource<C>>);

impl<C: SourceContext> NativeRef<C> {
    pub(crate) fn new(source: RefPtr<NewSource<C>>) -> Self {
        // `on_close` reads the wrapper with no JS frame on the stack.
        if !source.wrapper_unrooted.get() {
            source.upgrade_wrapper();
        }
        Self(source)
    }
}

impl<C: SourceContext> Clone for NativeRef<C> {
    fn clone(&self) -> Self {
        Self::new(self.0.clone())
    }
}

impl<C: SourceContext> core::ops::Deref for NativeRef<C> {
    type Target = NewSource<C>;
    fn deref(&self) -> &NewSource<C> {
        &self.0
    }
}

impl<C: SourceContext> Drop for NativeRef<C> {
    fn drop(&mut self) {
        if self.ref_count.get() == 2 {
            self.this_jsvalue.downgrade();
        }
    }
}

impl<C: SourceContext> core::ops::Deref for NewSource<C> {
    type Target = C;
    fn deref(&self) -> &C {
        &self.context
    }
}

impl<C: SourceContext> Drop for NewSource<C> {
    fn drop(&mut self) {
        self.context.deinit_fn();
    }
}

impl<C: SourceContext> NewSource<C> {
    /// Point the `owner` slot at the GC cell of the peer producing into this
    /// source (its `producer` backref), so rooting the source roots the
    /// producer. `JSValue::UNDEFINED` clears; no-op without a JS wrapper.
    pub fn set_owner(&self, value: JSValue) {
        if let Some(this) = self.this_jsvalue.try_get() {
            C::js_owner_set_cached(this, &self.global_this(), value);
        }
    }

    /// Same as [`Self::set_owner`] for the `sinkOwner` slot: roots the peer
    /// this source pipes into (its `sink` backref).
    pub fn set_sink_owner(&self, value: JSValue) {
        if let Some(this) = self.this_jsvalue.try_get() {
            C::js_sink_owner_set_cached(this, &self.global_this(), value);
        }
    }

    #[inline]
    pub fn global_this(&self) -> jsc::GlobalRef {
        self.global_this.get()
    }

    pub fn update_ref(&self, enable: bool) {
        self.context.set_ref_unref(enable);
    }

    pub fn cancel(&self) {
        if self.cancelled.get() {
            return;
        }
        self.cancelled.set(true);
        C::on_cancel(self);
        self.producer.take().close(None);
    }

    fn is_reader_live(&self) -> bool {
        self.reader_context
            .get()
            .is_none_or(|context| self.global_this().bun_vm().is_context_live(context))
    }

    /// Tell the C++ `JSNativeStreamSourceAdapter` (if a stream consumer attached one) that the native side closed.
    pub fn on_close(&self) {
        if self.cancelled.get() || !self.is_reader_live() {
            return;
        }
        // A finalized wrapper reads `None` here (see `this_jsvalue`), so a close after GC is a no-op.
        let Some(this_jsvalue) = self.this_jsvalue.try_get() else {
            return;
        };
        let Some(adapter) = C::js_close_adapter_get_cached(this_jsvalue) else {
            return;
        };
        if !adapter.is_cell() {
            return;
        }
        let global_this = &*self.global_this();
        C::js_close_adapter_set_cached(this_jsvalue, global_this, JSValue::UNDEFINED);
        Bun__NativeStreamSourceAdapter__onClose(global_this, adapter);
    }

    /// A stream that [`ReadableStream::try_lock_native`] locked has no reader or controller, so its source ends it: errored with `err`, else closed.
    pub fn end_locked_stream(&self, err: Option<&streams::StreamError>) {
        if !self.is_reader_live() {
            return;
        }
        let Some(this_jsvalue) = self.this_jsvalue.try_get() else {
            return;
        };
        let global_this = &*self.global_this();
        let reason = err.map_or(JSValue::ZERO, |err| err.to_js(global_this));
        crate::dispatch::fold(bun_jsc::cpp::Bun__NativeStreamSource__endLockedStream(
            this_jsvalue,
            global_this,
            reason,
        ));
    }

    fn upgrade_wrapper(&self) {
        if self.this_jsvalue.is_not_empty() {
            self.this_jsvalue.upgrade(&self.global_this());
        }
    }

    /// The producer's ref leaves the wrapper collectable. [`SourceContext::wrapper_finalized`]
    /// tells the producer if that happens.
    pub fn unroot_wrapper(&self) {
        self.wrapper_unrooted.set(true);
        self.this_jsvalue.downgrade();
    }

    /// Undo [`Self::unroot_wrapper`]: a consumer that does not hold the wrapper takes the bytes.
    pub fn root_wrapper(&self) {
        self.wrapper_unrooted.set(false);
        if self.ref_count.get() > 1 {
            self.upgrade_wrapper();
        }
    }

    /// The object to give [`ReadableStream::from_native`].
    pub(crate) fn wrap<'a>(
        this: RefPtr<Self>,
        cx: &'a bun_jsc::JsThread<'_>,
    ) -> jsc::WrapperGuard<'a, Self> {
        let this = C::js_wrap(this, cx.global());
        if let Some(context) = cx.vm().as_context_that_stops_early(cx.context()) {
            // SAFETY: the wrapper just made owns this heap allocation; the handle leaves its
            // context when this is dropped.
            unsafe { jsc::AbortHandle::arm_owner(this.as_ptr(), context) };
        }
        this
    }

    fn into_readable_stream(this: RefPtr<Self>, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        ReadableStream::from_native(cx.global(), Self::wrap(this, cx).to_js())
    }

    pub fn memory_cost(&self) -> usize {
        self.context.memory_cost_fn()
    }
}

// ─── codegen-facing inherent methods ─────────────────────────────────────────
// The thunks of `ReadableStream.bind.ts` call these by exact name on `NewSource<C>`.
impl<C: SourceContext> NewSource<C> {
    pub fn pull(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        view: JsLocal<'_>,
        flags: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        // Cancelled with its graph: a read its leftover code still makes stays pending. ("Done"
        // would let that code carry on with what it takes for the whole of the data.)
        if self.abort_handle.context_stopped() {
            return Ok(jsc::JSPromise::create(global_this).to_js());
        }
        let view = view.to_js();
        let Some(mut buffer) = view.as_array_buffer(global_this) else {
            return Ok(JSValue::UNDEFINED);
        };
        let result = C::on_pull(self, buffer.slice_mut(), view);
        Self::process_result(this_value.to_js(), &cx, flags.to_js(), result)
    }

    pub fn start(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        self.global_this.set(global_this.into());
        self.reader_context.set(Some(cx.context().id()));
        match C::on_start(self) {
            streams::Start::Empty => Ok(JSValue::js_number(0.0)),
            streams::Start::Ready => Ok(JSValue::js_number(16384.0)),
            streams::Start::ChunkSize(size) => Ok(JSValue::js_number(size as f64)),
            streams::Start::Err(err) => Err(global_this.throw_value(err.to_js(global_this))),
            rc => rc.to_js(global_this),
        }
    }

    pub fn get_is_closed(&self) -> bool {
        self.is_closed.get()
    }

    fn process_result(
        this_jsvalue: JSValue,
        cx: &bun_jsc::JsThread<'_>,
        flags: JSValue,
        result: streams::Result<'_>,
    ) -> JsResult<JSValue> {
        match &result {
            streams::Result::Err(err) => {
                let js_err = err.to_js(cx.global());
                js_err.ensure_still_alive();
                Err(cx.global().throw_value(js_err))
            }
            streams::Result::Pending(_) => {
                let out = result.to_js(cx)?;
                C::js_pending_promise_set_cached(this_jsvalue, cx.global(), out);
                Ok(out)
            }
            streams::Result::TemporaryAndDone(_)
            | streams::Result::OwnedAndDone(_)
            | streams::Result::IntoArrayAndDone(_) => {
                // `flags` is a `pull()` argument. Bun's callers pass an array, but other code can pass anything.
                if flags.is_array() {
                    flags.put_index(cx.global(), 0, JSValue::TRUE)?;
                }
                result.to_js(cx)
            }
            _ => result.to_js(cx),
        }
    }

    pub fn cancel_from_js(&self, _: &mut JsScope<'_>) {
        self.cancel();
    }

    pub fn finalize(&self) {
        // The wrapper's ref, released after this, keeps the count > 0 across the refs this drops.
        if self.ref_count.get() > 1 {
            C::wrapper_finalized(self);
        }
    }

    pub fn drain_from_js(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let list = C::drain_internal_buffer(self);
        if list.len() > 0 {
            return jsc::ArrayBuffer::from_default_allocator(
                cx.global(),
                jsc::JSType::Uint8Array,
                list,
            );
        }
        Ok(JSValue::UNDEFINED)
    }

    // text/arrayBuffer/blob/bytes/json all share the same body modulo
    // `BufferActionTag`. Collapsed into one helper to avoid 5× drift.
    fn to_buffered_value_from_js(
        &self,
        cx: &mut JsScope<'_>,
        action: streams::BufferActionTag,
    ) -> JsResult<JSValue> {
        C::to_buffered_value(self, &cx.js_thread(), action)
    }

    pub fn text(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.to_buffered_value_from_js(cx, streams::BufferActionTag::Text)
    }

    pub fn array_buffer(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.to_buffered_value_from_js(cx, streams::BufferActionTag::ArrayBuffer)
    }

    pub fn blob(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.to_buffered_value_from_js(cx, streams::BufferActionTag::Blob)
    }

    pub fn bytes(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.to_buffered_value_from_js(cx, streams::BufferActionTag::Bytes)
    }

    pub fn json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.to_buffered_value_from_js(cx, streams::BufferActionTag::Json)
    }
}
