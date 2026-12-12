use core::cell::Cell;
use core::ptr::NonNull;

use crate::webcore::ReadableStream;
use bun_io::max_buf;
use bun_io::{BufferedReader, IoEvent, Owner, PollTag, ReadResult, ReaderFlags};
use bun_jsc::event_loop::EventLoop;
use bun_jsc::{JSValue, JsResult};
use bun_ptr::{Attached, Detach, ParentRef, RefCount, RefPtr};

use super::readable::Readable;
use super::{StdioResult, Subprocess};

// Intrusive, single-thread ref-count; `deinit` runs when the last ref drops.
#[derive(bun_ptr::RefCounted)]
#[ref_count(debug_name = "PipeReader")]
pub(crate) struct PipeReader {
    reader: BufferedReader,
    // Backref to owning Subprocess; cleared when `Readable::Pipe` lets go of this reader.
    // `ParentRef` encapsulates the single unsafe deref behind a safe `Deref`/`get()`;
    // the Subprocess owns this PipeReader (via `Readable::Pipe`) and is guaranteed
    // live whenever `process.is_some()`.
    // `'static` erases the borrow-checker lifetime (Subprocess is heap-pinned).
    process: Cell<Option<ParentRef<Subprocess<'static>>>>,
    event_loop: bun_io::EventLoopCtx,
    ref_count: RefCount<PipeReader>,
    /// Held from `start()` until the read ends or moves into a stream.
    start_ref: Cell<Option<RefPtr<PipeReader>>>,
    /// Taken by `start()`.
    stdio_result: Cell<StdioResult>,
}

// The end of the read releases `start_ref` and the ref in `Readable::Pipe`.
impl PipeReader {
    pub(crate) fn memory_cost(&self) -> usize {
        self.reader.memory_cost()
    }

    pub(crate) fn create(
        event_loop: &EventLoop,
        process: NonNull<Subprocess<'static>>,
        result: StdioResult,
        limit: Option<&max_buf::OwnerRef>,
    ) -> Attached<PipeReader> {
        let mut reader = BufferedReader::init();
        if let Some(limit) = limit {
            reader.set_maxbuf(limit.for_reader());
        }
        let this = RefPtr::new(PipeReader {
            ref_count: RefCount::init(),
            start_ref: Cell::new(None),
            process: Cell::new(Some(ParentRef::from(process))),
            reader,
            event_loop: event_loop.event_loop_ctx(),
            stdio_result: Cell::new(result),
        });
        let owner = Owner::new(PollTag::SubprocessPipeReader, this.as_ptr().cast());
        // SAFETY: `owner` points to the heap allocation that holds this reader.
        unsafe { this.reader.set_owner(owner) };
        this.into()
    }

    /// # Safety
    /// `this` is live. It may be freed.
    pub(crate) unsafe fn on_io(this: *mut Self, event: IoEvent) {
        // SAFETY: fn contract. Filling the buffer releases no ref.
        let result = unsafe { (*this).reader.read((*this).event_loop, Some(event)) };
        if !matches!(result, ReadResult::Pending) {
            // SAFETY: fn contract.
            unsafe { RefPtr::init_ref(this) }.on_read_result(result);
        }
    }

    pub(crate) fn read_all(self: &RefPtr<Self>) {
        if self.process.get().is_some() {
            self.on_read_result(self.reader.read(self.event_loop, None));
        }
    }

    /// `read_all` for a reader that may be paused.
    pub(crate) fn resume(self: &RefPtr<Self>) {
        if !self.reader.is_done() {
            self.on_read_result(self.reader.unpause());
            self.read_all();
        }
    }

    /// Synchronously reads what is in the pipe, like `read_all` does on POSIX.
    #[cfg(windows)]
    pub(crate) fn read_available(self: &RefPtr<Self>) {
        if let Some(event) = self.reader.try_read() {
            self.on_read_result(self.reader.read(self.event_loop, Some(event)));
        }
    }

    pub(crate) fn start(self: &RefPtr<Self>, lazy: bool) {
        self.start_ref.set(Some(self.clone()));
        self.reader
            .update_flags(|f| f.insert(ReaderFlags::SOCKET | ReaderFlags::NONBLOCKING));
        let pipe = self.stdio_result.take().unwrap();
        // Only reads charge `maxBuffer`, so a reader that has one reads before JS first pulls.
        if lazy && !self.reader.has_maxbuf() {
            // No read until JS first pulls, so that the child blocks on the pipe.
            return self.reader.set_exclusive_pipe(self.event_loop, pipe);
        }
        let started = self.reader.start_exclusive_pipe(self.event_loop, pipe);
        self.on_read_result(started.unwrap_or_else(ReadResult::Err));
    }

    fn on_read_result(self: &RefPtr<Self>, result: ReadResult) {
        let output = match result {
            ReadResult::Pending => return,
            ReadResult::Done => Readable::Buffer(self.reader.take_buffer().into_boxed_slice()),
            ReadResult::Err(err) => {
                let bytes = self.reader.take_buffer().into_boxed_slice();
                // Release the fd now, as EOF does, so a child still writing gets EPIPE.
                self.reader.deinit();
                Readable::Errored(bytes, err)
            }
        };
        self.start_ref.set(None);
        if let Some(process) = self.process.take() {
            process.on_output_read(self, output);
        }
    }

    pub(super) fn inject_error(self: &RefPtr<Self>, err: bun_sys::Error) {
        self.on_read_result(ReadResult::Err(err));
    }

    pub(crate) fn update_ref(&self, add: bool) {
        self.reader.update_ref(add);
    }

    pub(crate) fn watch(self: &RefPtr<Self>) {
        if !self.reader.is_done() {
            self.on_read_result(self.reader.watch(self.event_loop));
        }
    }

    pub(crate) fn close(self: &RefPtr<Self>) {
        self.on_read_result(self.reader.close());
    }

    pub(crate) fn to_js(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        let stream = ReadableStream::from_pipe(cx, &self.reader);
        self.start_ref.set(None);
        stream
    }

    pub(crate) fn finalize(&self) {
        if self.start_ref.take().is_some() {
            self.reader.deinit();
        }
    }
}

impl Detach for PipeReader {
    fn detach(&self) {
        self.process.set(None);
    }
}

impl Drop for PipeReader {
    fn drop(&mut self) {
        debug_assert!(self.reader.is_done());
    }
}
