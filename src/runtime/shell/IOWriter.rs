//! Abstraction to allow multiple writers that can write to a file descriptor.
//!
//! This exists because kqueue/epoll does not work when registering multiple
//! poll events on the same file descriptor.
//!
//! One way to get around this limitation is to just call `.dup()` on the file
//! descriptor, which we do for the top-level stdin/stdout/stderr. But calling
//! `.dup()` for every concurrent writer is expensive.
//!
//! So `IOWriter` is essentially a writer queue to a file descriptor.
//!
//! `IOWriter` is also reference counted (`Rc`), which simplifies management of
//! the file descriptor.

use bun_collections::VecExt;
use bun_ptr::{CellExt as _, OptionCellExt as _, VecCellExt as _};
use core::cell::{Cell, RefCell};
use std::rc::Rc;

use bun_io::{
    BufferedWriteHandler, BufferedWriter, IoEvent, Owner, PollTag, WriteHandler, WriteStatus,
};
use bun_sys::{self as sys, E, Fd, MaybeOwnedFile};

use crate::shell::interpreter::{
    EventLoopHandle, Interpreter, NodeId, ShellInterpreter, ShellInterpreterPtr,
};
use crate::shell::util::OutKind;
use crate::shell::yield_::Yield;

// ──────────────────────────────────────────────────────────────────────────
// ChildPtr
// ──────────────────────────────────────────────────────────────────────────

/// In the NodeId-arena port, a "writer child" is `(NodeId, WriterTag)` — the
/// id of the owning state node plus a tag saying which `on_io_writer_chunk`
/// impl to dispatch to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct ChildPtr {
    pub node: NodeId,
    pub(crate) tag: WriterTag,
}

impl ChildPtr {
    const NULL: ChildPtr = ChildPtr {
        node: NodeId::NONE,
        tag: WriterTag::Cmd,
    };

    #[inline]
    pub(crate) const fn new(node: NodeId, tag: WriterTag) -> ChildPtr {
        ChildPtr { node, tag }
    }

    #[inline]
    fn is_null(self) -> bool {
        self.node == NodeId::NONE
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum WriterTag {
    /// Builtin running inside a Cmd — dispatch via `Builtin::on_io_writer_chunk`.
    Builtin,
    Cmd,
    CondExpr,
    Pipeline,
    /// A `subproc::PipeReader` of the Cmd.
    Subproc(OutKind),
}

// ──────────────────────────────────────────────────────────────────────────
// Flags / Writer queue entry
// ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Polling {
    #[default]
    Off,
    /// Anything pollable that is not known to be a socket.
    Fifo,
    #[cfg(not(windows))]
    Socket,
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Flags {
    pub(crate) polling: Polling,
    #[cfg(not(windows))]
    pub(crate) nonblock: bool,
    pub(crate) broken_pipe: bool,
}

impl Flags {
    #[inline]
    fn is_pollable(self) -> bool {
        self.polling != Polling::Off
    }
}

/// One queued chunk: which child enqueued it, how many bytes (in `buf`), how
/// many of those have been written so far.
struct Writer {
    ptr: ChildPtr,
    len: usize,
    written: usize,
}

impl Writer {
    #[inline]
    fn wrote_everything(&self) -> bool {
        self.written >= self.len
    }
    #[inline]
    fn is_dead(&self) -> bool {
        self.ptr.is_null()
    }
    #[inline]
    fn set_dead(&mut self) {
        self.ptr = ChildPtr::NULL;
    }
}

// PERF: an inline small-vec may be worth it — profile if hot; smallvec crate.
type Writers = Vec<Writer>;

/// ~128kb. We shrink `buf` when we reach the last writer, but if that never
/// happens we shrink when it exceeds this threshold.
const SHRINK_THRESHOLD: usize = 1024 * 128;

// ──────────────────────────────────────────────────────────────────────────
// IOWriter
// ──────────────────────────────────────────────────────────────────────────

#[derive(Default)]
struct Queue {
    writers: Writers,
    buf: Vec<u8>,
    writer_idx: usize,
    total_bytes_written: usize,
}

pub(crate) struct IOWriter {
    /// Declared before `file`: the poll is unregistered before the fd is closed.
    writer: BufferedWriter,
    /// `Some` while a write is in flight.
    #[cfg(windows)]
    inflight_write_ref: Cell<Option<Rc<IOWriter>>>,
    file: sys::CloseOnDrop,
    queue: RefCell<Queue>,
    /// Set by `fail_pending_writers`, briefly by `Handler::on_error` on Windows. A writer with a
    /// stored error is dead: `enqueue` must reject new
    /// chunks with this error instead of queueing them (see
    /// `handle_dead_writer`). The syscall error is kept (not the derived
    /// `SystemError`) so each rejected chunk gets its own freshly-derived
    /// `SystemError`.
    err: Cell<Option<sys::Error>>,
    evtloop: EventLoopHandle,
    is_writing: Cell<bool>,
    started: Cell<bool>,
    flags: Cell<Flags>,
    /// Backref to the owning interpreter for async-poll callbacks (which must
    /// drive `Yield::run`).
    interp: ShellInterpreterPtr,
    /// The JS-side captured stdout/stderr.
    pub(crate) captured: Option<Cell<Vec<u8>>>,
}

impl IOWriter {
    /// Used by `ShellSubprocess::spawn` to decide `no_sigpipe`.
    #[inline]
    #[cfg(not(windows))]
    pub(crate) fn is_socket(&self) -> bool {
        self.flags.get().polling == Polling::Socket
    }

    /// `interp` must outlive this writer (it owns the IO struct that holds this `Rc`).
    pub(crate) fn init(
        file: sys::File,
        flags: Flags,
        evtloop: EventLoopHandle,
        interp: ShellInterpreterPtr,
        captured: Option<Cell<Vec<u8>>>,
    ) -> Rc<IOWriter> {
        let this = Rc::new(IOWriter {
            writer: BufferedWriter::default(),
            #[cfg(windows)]
            inflight_write_ref: Cell::new(None),
            file: file.into(),
            queue: RefCell::default(),
            err: Cell::new(None),
            evtloop,
            is_writing: Cell::new(false),
            started: Cell::new(false),
            flags: Cell::new(flags),
            interp,
            captured,
        });
        let ptr = Rc::as_ptr(&this).cast_mut();
        let owner = Owner::new(PollTag::ShellIoWriter, ptr.cast());
        // SAFETY: `owner` points to the heap allocation that holds this writer.
        unsafe { this.writer.set_owner(owner) };
        crate::shell_log!("IOWriter(0x{:x}, fd={}) init", ptr as usize, this.fd());
        this
    }

    #[inline]
    pub(crate) fn fd(&self) -> Fd {
        self.file.fd()
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let Ok(s) = self.queue.try_borrow() else {
            return 0;
        };
        let mut cost = core::mem::size_of::<IOWriter>();
        cost += s.buf.capacity();
        cost += s.writers.capacity() * core::mem::size_of::<Writer>();
        cost += self.writer.memory_cost();
        cost += self.captured.as_ref().map_or(0, |it| it.capacity());
        cost
    }

    pub(crate) fn capture(&self, chunk: &[u8]) {
        if let Some(captured) = &self.captured {
            captured.extend_from_slice(chunk);
        }
    }

    /// The output of a subprocess is captured when its pipe closes.
    fn tee(&self, from: ChildPtr, chunk: &[u8]) {
        if !matches!(from.tag, WriterTag::Subproc(_)) {
            self.capture(chunk);
        }
    }

    /// `bun_io::EventLoopHandle` is an opaque `*mut c_void` that the io-layer
    /// `FilePollVTable` round-trips back to the runtime. We pass the address of
    /// the stored `bun_event_loop::EventLoopHandle` so the (runtime-registered)
    /// vtable can recover it.
    #[inline]
    fn io_evtloop(&self) -> bun_io::EventLoopHandle {
        // SAFETY: `bun_io::EventLoopHandle` stores `*mut c_void` purely for
        // type-erasure; vtable consumers treat the pointee as read-only
        self.evtloop.as_event_loop_ctx()
    }

    // ── start ────────────────────────────────────────────────────────────

    fn __start(self: &Rc<Self>) -> sys::Result<()> {
        let (fd, pollable) = (self.fd(), self.flags.get().is_pollable());
        crate::shell_log!("IOWriter(fd={}) __start()", fd);
        let file = MaybeOwnedFile::Borrowed(fd);
        let started = self
            .writer
            .start(&self.handler(None), self.io_evtloop(), file, pollable);
        if let Err(e) = started {
            #[cfg(not(windows))]
            {
                // We get this if we pass in a file descriptor that is not
                // pollable, for example a special character device like
                // /dev/null. If so, restart with polling disabled.
                //
                // It's also possible on Linux for EINVAL to be returned
                // when registering multiple writable/readable polls for the
                // same file descriptor. The shell code here makes sure to
                // _not_ run into that case, but it is possible.
                if e.get_errno() == E::EINVAL {
                    crate::shell_log!("IOWriter(fd={}) got EINVAL", fd);
                    self.flags.set(Flags::default());
                    return self.__start();
                }
                #[cfg(any(target_os = "linux", target_os = "android"))]
                {
                    // On linux regular files are not pollable and return EPERM,
                    // so restart if that's the case with polling disabled.
                    if e.get_errno() == E::EPERM {
                        self.flags.set(Flags::default());
                        return self.__start();
                    }
                }
            }
            return Err(e);
        }
        #[cfg(not(windows))]
        {
            use bun_io::FilePollFlag;
            let flags = self.flags.get();
            if flags.nonblock {
                self.writer.set_poll_flag(FilePollFlag::Nonblocking);
            }
            // On macOS `sendto` with MSG_DONTWAIT can still block, unless the fd is O_NONBLOCK.
            let sendto_msg_nowait_blocks = cfg!(target_os = "macos");
            if flags.polling == Polling::Socket && (!sendto_msg_nowait_blocks || flags.nonblock) {
                self.writer.set_poll_flag(FilePollFlag::Socket);
            } else if flags.is_pollable() {
                self.writer.set_poll_flag(FilePollFlag::Fifo);
                self.writer
                    .set_lets_other_threads_run(bun_core::js_threads::enabled());
            }
        }
        Ok(())
    }

    /// Idempotent write call.
    ///
    /// Failures are *returned* (`WriteOutcome::Failed`), never dispatched from
    /// here: the caller sits inside the enqueuing child's trampoline, so the
    /// error completion has to bounce off it (`on_sync_error`) instead of
    /// re-entering `Yield::run` (see `DbgDepthGuard`).
    fn write(self: &Rc<Self>) -> WriteOutcome {
        debug_assert!(self.flags.get().is_pollable());

        if !self.started.get() {
            crate::shell_log!("IOWriter(fd={}) starting", self.fd());
            // Set before the fallible `__start` so a later enqueue does not
            // retry it.
            self.started.set(true);
            if let Err(e) = self.__start() {
                return WriteOutcome::Failed(e);
            }
            #[cfg(not(windows))]
            {
                // no poll means it's a file which does not
                // support polling for writeability and we should just write to it
                if !self.writer.has_poll() {
                    debug_assert!(!self.flags.get().is_pollable());
                    return WriteOutcome::IsActuallyFile;
                }
                return WriteOutcome::Suspended;
            }
            #[cfg(windows)]
            return WriteOutcome::Suspended;
        }

        #[cfg(windows)]
        {
            crate::shell_log!(
                "IOWriter(fd={}) write() is_writing={}",
                self.fd(),
                self.is_writing.get()
            );
            if self.is_writing.replace(true) {
                return WriteOutcome::Suspended;
            }
            self.writer.start_with_current_source(&self.handler(None));
            return WriteOutcome::Suspended;
        }

        #[cfg(not(windows))]
        {
            debug_assert!(self.writer.has_poll());
            // A one-shot poll that fired has to be re-armed.
            if self.writer.is_watching() {
                return WriteOutcome::Suspended;
            }
            let (file, pollable) = (
                MaybeOwnedFile::Borrowed(self.fd()),
                self.flags.get().is_pollable(),
            );
            if let Err(e) =
                self.writer
                    .start(&self.handler(None), self.io_evtloop(), file, pollable)
            {
                return WriteOutcome::Failed(e);
            }
            WriteOutcome::Suspended
        }
    }

    // ── queue management ────────────────────────────────────────────────

    /// Cancel the chunks enqueued by the given child by marking them as dead.
    pub(crate) fn cancel_chunks(&self, ptr: ChildPtr) {
        let s = &mut *self.queue.borrow_mut();
        if s.writers.is_empty() {
            return;
        }
        let idx = s.writer_idx;
        if idx >= s.writers.len() {
            return;
        }
        for w in &mut s.writers[idx..] {
            if w.ptr == ptr {
                w.set_dead();
            }
        }
    }

    /// Only does things on windows.
    #[inline]
    fn set_writing(&self, writing: bool) {
        #[cfg(windows)]
        {
            self.is_writing.set(writing);
        }
        let _ = writing;
    }
}

impl Queue {
    /// Skips over dead children and increments `total_bytes_written` by the
    /// amount they would have written so the buf is skipped as well.
    fn skip_dead(&mut self) {
        while self.writer_idx < self.writers.len() {
            let w = &self.writers[self.writer_idx];
            if w.is_dead() {
                self.total_bytes_written += w.len - w.written;
                self.writer_idx += 1;
                continue;
            }
            return;
        }
    }

    fn wrote_everything(&self) -> bool {
        self.total_bytes_written >= self.buf.len()
    }

    // ── buffer slicing ──────────────────────────────────────────────────

    /// Returns the buffer of data that needs to be written for the *current*
    /// writer.
    fn get_buffer(&mut self) -> &[u8] {
        self.skip_dead();
        if self.writer_idx >= self.writers.len() {
            return &[];
        }
        let remaining = {
            let writer = &self.writers[self.writer_idx];
            debug_assert!(writer.len != writer.written);
            writer.len - writer.written
        };
        let start = self.total_bytes_written;
        &self.buf[start..start + remaining]
    }

    // ── bump (chunk completed) ──────────────────────────────────────────

    /// Advance past `current_writer`, shrinking `buf` if appropriate, and
    /// return the `Yield` for the child's `on_io_writer_chunk` callback.
    fn bump(&mut self, current_idx: usize) -> Yield {
        let (is_dead, written, child_ptr) = {
            let w = &self.writers[current_idx];
            (w.is_dead(), w.written, w.ptr)
        };

        if is_dead {
            self.skip_dead();
        } else {
            debug_assert!(self.writers[current_idx].written == self.writers[current_idx].len);
            self.writer_idx += 1;
        }

        if self.writer_idx >= self.writers.len() {
            self.buf.clear();
            self.writer_idx = 0;
            self.writers.clear();
            self.total_bytes_written = 0;
        } else if self.total_bytes_written >= SHRINK_THRESHOLD {
            self.buf.drain_front(self.total_bytes_written);
            self.total_bytes_written = 0;
            // Drop the *prefix* of the writers queue: Vec::drain(..idx).
            self.writers.drain(..self.writer_idx);
            self.writer_idx = 0;
            if cfg!(debug_assertions) && !self.writers.is_empty() {
                debug_assert!(self.buf.len() >= self.writers[0].len);
            }
        }

        if !is_dead {
            return Yield::OnIoWriterChunk {
                child: child_ptr,
                written,
                err: None,
            };
        }
        Yield::done()
    }
}

impl IOWriter {
    // ── file write (non-pollable sync path) ─────────────────────────────

    /// Tees the `amt` bytes at the current position into the capture, and advances the counters.
    fn record_write_progress(&self, s: &mut Queue, idx: usize, amt: usize) {
        let lo = s.total_bytes_written;
        self.tee(s.writers[idx].ptr, &s.buf[lo..lo + amt]);
        s.total_bytes_written += amt;
        s.writers[idx].written += amt;
    }

    /// `child` is the writer being enqueued (see `on_sync_error`).
    fn do_file_write(self: &Rc<Self>, child: ChildPtr) -> Yield {
        let mut s = self.queue.borrow_mut();
        debug_assert!(!self.flags.get().is_pollable());
        debug_assert!(s.writer_idx < s.writers.len());

        scopeguard::defer! { self.set_writing(false); }
        s.skip_dead();

        let idx = s.writer_idx;
        debug_assert!(!s.writers[idx].is_dead());

        let buf = s.get_buffer();
        debug_assert!(!buf.is_empty());

        let result = drain_buffered_data(self, buf, u32::MAX as usize);
        let amt = match result {
            bun_io::WriteResult::Done(amt) | bun_io::WriteResult::Wrote(amt) => amt,
            #[cfg(windows)]
            bun_io::WriteResult::Pending(_) => {
                let err = sys::Error::from_code(E::EAGAIN, sys::Tag::write);
                return self.on_sync_error(child, err);
            }
            #[cfg(not(windows))]
            bun_io::WriteResult::Pending(amt) => {
                // EAGAIN from a target that was classified non-pollable (a
                // FIFO or chardev opened by path with O_NONBLOCK). Record the
                // partial write and restart this writer on the pollable path.
                self.record_write_progress(&mut s, idx, amt);
                drop(s);
                self.flags.update(|f| Flags {
                    polling: match f.polling {
                        Polling::Off | Polling::Fifo => Polling::Fifo,
                        Polling::Socket => Polling::Socket,
                    },
                    nonblock: true,
                    ..f
                });
                self.started.set(false);
                return match self.write() {
                    WriteOutcome::Suspended => Yield::suspended(),
                    WriteOutcome::IsActuallyFile => {
                        self.on_sync_error(child, sys::Error::from_code(E::EAGAIN, sys::Tag::write))
                    }
                    WriteOutcome::Failed(e) => self.on_sync_error(child, e),
                };
            }
            // The caller is inside the enqueuing child's trampoline, so the
            // error completion is returned, not `Yield::run` from here.
            bun_io::WriteResult::Err(e) => return self.on_sync_error(child, e),
        };
        self.record_write_progress(&mut s, idx, amt);
        if !s.writers[idx].wrote_everything() {
            // The only case where we get partial writes is when an error is
            // encountered, which returns above.
            unreachable!(
                "IOWriter.doFileWrite: child.wroteEverything() is false. This is unexpected behavior and indicates a bug in Bun. Please file a GitHub issue."
            );
        }
        s.bump(idx)
    }

    // ── poll callback ───────────────────────────────────────────────────

    pub(crate) fn on_io(self: &Rc<Self>, event: IoEvent) {
        // SAFETY: the interpreter owns every `Rc` except that of a write in flight, which a node waits
        // for. At VM teardown on Windows, the last event is reported before the finalizers run.
        let interp = unsafe { self.interp.get() };
        self.writer.on_io(&self.handler(Some(interp)), event);
    }

    fn handler<'a>(self: &'a Rc<Self>, interp: Option<&'a ShellInterpreter>) -> Handler<'a> {
        Handler {
            io_writer: self,
            interp,
        }
    }

    /// The `BufferedWriter.onWrite` hook. Runs on the event loop when the fd
    /// is writable.
    fn on_write_pollable(
        self: &Rc<Self>,
        interp: &ShellInterpreter,
        amount: usize,
        status: WriteStatus,
    ) {
        self.set_writing(false);
        let mut s = self.queue.borrow_mut();
        debug_assert!(self.flags.get().is_pollable());

        if s.writer_idx >= s.writers.len() {
            return;
        }
        let idx = s.writer_idx;
        if !s.writers[idx].is_dead() {
            self.record_write_progress(&mut s, idx, amount);
            if status == WriteStatus::EndOfFile {
                let last = idx == s.writers.len().saturating_sub(1);
                let not_fully_written = if last {
                    true
                } else {
                    s.writers[idx].written < s.writers[idx].len
                };
                if !not_fully_written {
                    return;
                }
                // The other end of the socket/pipe closed (e.g. `ls | echo`).
                drop(s);
                let err = sys::Error::from_code(E::EPIPE, sys::Tag::write);
                self.fail_pending_writers(interp, &err, None);
                return;
            }
        }
        if s.writers[idx].is_dead() || s.writers[idx].wrote_everything() {
            let next = s.bump(idx);
            drop(s);
            next.run(interp);
            s = self.queue.borrow_mut();
        }

        if !s.wrote_everything() && s.writer_idx < s.writers.len() {
            drop(s);
            #[cfg(windows)]
            {
                self.set_writing(true);
                self.writer.write(&self.handler(Some(interp)));
            }
            #[cfg(not(windows))]
            {
                debug_assert!(self.writer.has_poll());
                self.writer.register_poll(&self.handler(Some(interp)));
            }
        }
    }

    /// Fails every chunk still queued, oldest first, each with its own error
    /// completion: a builtin that queues one chunk per item waits for one
    /// completion per chunk. A child that finishes at its first error has to
    /// `cancel_chunks` there. The first chunk of `withhold` is returned
    /// instead of run (see `on_sync_error`).
    pub(crate) fn fail_pending_writers(
        self: &Rc<Self>,
        interp: &ShellInterpreter,
        err: &sys::Error,
        withhold: Option<ChildPtr>,
    ) -> Option<Yield> {
        self.set_writing(false);
        if err.get_errno() == E::EPIPE {
            self.flags.update(|f| Flags {
                broken_pipe: true,
                ..f
            });
        }
        // Mark the writer dead before any completion below runs: a child that
        // enqueues from its callback (the next statement, the RHS of `&&`, ...)
        // must be rejected by `handle_dead_writer`, not queued onto a writer
        // whose handle the error path is tearing down.
        self.err.set(Some(err.clone()));
        // `SystemError` owns `bun_core::String`s by value (no shared refcount
        // yet), so each completion derives a fresh one.
        let completion = |child| Yield::OnIoWriterChunk {
            child,
            written: 0,
            err: Some(err.to_shell_system_error()),
        };
        // Writers before writer_idx have already had their callback fired and
        // may have been freed; only notify the still-pending ones.
        let mut idx = self.queue.borrow().writer_idx;
        let mut withheld: Option<usize> = None;
        loop {
            // Read every iteration: a completion may `cancel_chunks` the entries behind it.
            let Some(child) = self.queue.borrow().writers.get(idx).map(|w| w.ptr) else {
                break;
            };
            idx += 1;
            if child.is_null() {
                continue;
            }
            if withheld.is_none() && withhold == Some(child) {
                withheld = Some(idx - 1);
                continue;
            }
            completion(child).run(interp);
        }
        let mut s = self.queue.borrow_mut();
        let withheld = withheld
            .map(|i| &s.writers[i])
            .filter(|w| !w.is_dead())
            .map(|w| completion(w.ptr));
        s.total_bytes_written = 0;
        s.writer_idx = 0;
        s.buf.clear();
        s.writers.clear();
        withheld
    }

    /// Synchronous write failure while `child`'s `enqueue` call (and therefore
    /// its trampoline) is still on the stack. `child`'s error completion is
    /// *returned* so that trampoline delivers it after `enqueue` unwinds;
    /// calling `on_error` here instead would re-enter `Yield::run` once per
    /// failing command and fire `child`'s callback from inside its own
    /// `enqueue`. Usually `child`'s chunk is the only pending one (a
    /// synchronous failure is the first write attempt of a batch); if a poll
    /// re-registration fails while other chunks are still queued, those are
    /// dispatched the way the async path dispatches them.
    fn on_sync_error(self: &Rc<Self>, child: ChildPtr, err: sys::Error) -> Yield {
        Yield::OnIoWriterError(Rc::clone(self), err, child)
    }

    // ── enqueue ─────────────────────────────────────────────────────────

    /// A writer that already reported a fatal error must not accept new
    /// chunks: `PosixBufferedWriter::report_error_and_close` closes the handle after
    /// `on_error` returns, so a chunk queued from inside the completion
    /// callbacks (or any later one) would wait on a poll that is being torn
    /// down, and a later `write()` would run with `handle == Closed` (the
    /// pollable path asserts `handle == Poll`). Broken pipes are the EPIPE
    /// flavor of the same thing. Report the error to the child instead of
    /// queueing the chunk.
    fn handle_dead_writer(&self, ptr: ChildPtr) -> Option<Yield> {
        if self.flags.get().broken_pipe {
            let err = sys::Error::from_code(E::EPIPE, sys::Tag::write).to_system_error();
            return Some(Yield::OnIoWriterChunk {
                child: ptr,
                written: 0,
                err: Some(err),
            });
        }
        if self.err.is_some() {
            return Some(Yield::OnIoWriterChunk {
                child: ptr,
                written: 0,
                // `SystemError` owns its `bun_core::String`s by value, so
                // derive a fresh one per rejected chunk (see `on_error`).
                err: self
                    .err
                    .with_taken(|err| err.as_ref().map(sys::Error::to_shell_system_error)),
            });
        }
        None
    }

    fn enqueue_file(self: &Rc<Self>, child: ChildPtr) -> Yield {
        if self.is_writing.get() {
            return Yield::suspended();
        }
        // The pollable path sets `started` in write(); the non-pollable file
        // path bypasses write() entirely, so set it here.
        self.started.set(true);
        self.set_writing(true);
        self.do_file_write(child)
    }

    /// You MUST have already added the data to `self.queue`!
    /// `child` is the writer that was just pushed (see `on_sync_error`).
    fn enqueue_internal(self: &Rc<Self>, child: ChildPtr) -> Yield {
        debug_assert!(!self.flags.get().broken_pipe);
        debug_assert!(self.err.is_none());
        if !self.flags.get().is_pollable() {
            return self.enqueue_file(child);
        }
        let outcome = self.write();
        #[cfg(windows)]
        if let Some(refused) = self.err.take() {
            return self.on_sync_error(child, refused);
        }
        match outcome {
            WriteOutcome::Suspended => Yield::suspended(),
            #[cfg(not(windows))]
            WriteOutcome::IsActuallyFile => self.enqueue_file(child),
            WriteOutcome::Failed(e) => self.on_sync_error(child, e),
        }
    }

    /// Queue `buf` for writing; when the chunk completes (or errors),
    /// `child`'s `on_io_writer_chunk` fires.
    pub(crate) fn enqueue(self: &Rc<Self>, child: ChildPtr, buf: &[u8]) -> Yield {
        if let Some(y) = self.handle_dead_writer(child) {
            return y;
        }
        if buf.is_empty() {
            return Yield::OnIoWriterChunk {
                child,
                written: 0,
                err: None,
            };
        }
        let mut s = self.queue.borrow_mut();
        s.buf.extend_from_slice(buf);
        s.writers.push(Writer {
            ptr: child,
            len: buf.len(),
            written: 0,
        });
        drop(s);
        self.enqueue_internal(child)
    }
}

enum WriteOutcome {
    Suspended,
    /// The write/poll-registration failed synchronously; the caller turns this
    /// into the enqueuing child's error completion (`on_sync_error`).
    Failed(sys::Error),
    #[cfg(not(windows))]
    IsActuallyFile,
}

struct Handler<'a> {
    io_writer: &'a Rc<IOWriter>,
    /// `None` when called from `enqueue`, where the interpreter may already be borrowed.
    interp: Option<&'a ShellInterpreter>,
}

impl BufferedWriteHandler for Handler<'_> {
    fn with_buffer<R>(&self, f: impl FnOnce(&[u8]) -> R) -> R {
        f(self.io_writer.queue.borrow_mut().get_buffer())
    }
}

impl WriteHandler for Handler<'_> {
    fn on_write(&self, amount: usize, status: WriteStatus) {
        debug_assert!(self.interp.is_some());
        if let Some(interp) = self.interp {
            self.io_writer.on_write_pollable(interp, amount, status);
        }
    }

    fn on_error(&self, err: sys::Error) {
        match self.interp {
            Some(interp) => drop(self.io_writer.fail_pending_writers(interp, &err, None)),
            // Windows: synchronous write error, taken by `enqueue_internal`.
            None => self.io_writer.err.set(Some(err)),
        }
    }

    fn on_close(&self) {
        self.io_writer.set_writing(false);
    }

    #[cfg(windows)]
    fn set_has_inflight_write(&self, value: bool) {
        let this = self.io_writer;
        this.inflight_write_ref.set(value.then(|| Rc::clone(this)));
    }
}

// ──────────────────────────────────────────────────────────────────────────
// drainBufferedData / tryWrite (file path)
// ──────────────────────────────────────────────────────────────────────────

/// TODO: This function is a copy of PipeWriter's.
fn try_write_with_write_fn(
    fd: Fd,
    buf: &[u8],
    write_fn: fn(Fd, &[u8]) -> sys::Maybe<usize>,
) -> bun_io::WriteResult {
    let mut offset: usize = 0;
    while offset < buf.len() {
        match write_fn(fd, &buf[offset..]) {
            Err(err) => {
                if err.is_retry() {
                    return bun_io::WriteResult::Pending(offset);
                }
                // Return EPIPE as an error so it propagates properly.
                return bun_io::WriteResult::Err(err);
            }
            Ok(wrote) => {
                offset += wrote;
                if wrote == 0 {
                    return bun_io::WriteResult::Done(offset);
                }
            }
        }
    }
    bun_io::WriteResult::Wrote(offset)
}

fn drain_buffered_data(
    parent: &IOWriter,
    buf: &[u8],
    max_write_size: usize,
) -> bun_io::WriteResult {
    let trimmed = if max_write_size < buf.len() && max_write_size > 0 {
        &buf[..max_write_size]
    } else {
        buf
    };
    let mut drained: usize = 0;
    while drained < trimmed.len() {
        match try_write_with_write_fn(parent.fd(), buf, sys::write) {
            bun_io::WriteResult::Pending(pending) => {
                drained += pending;
                return bun_io::WriteResult::Pending(drained);
            }
            bun_io::WriteResult::Wrote(amt) => {
                drained += amt;
            }
            bun_io::WriteResult::Err(err) => {
                // Reported as an error even after a partial write: the caller
                // (`do_file_write`) fails the whole chunk either way, and it
                // must not dispatch the failure from under the trampoline.
                return bun_io::WriteResult::Err(err);
            }
            bun_io::WriteResult::Done(amt) => {
                drained += amt;
                return bun_io::WriteResult::Done(drained);
            }
        }
    }
    bun_io::WriteResult::Wrote(drained)
}

// ──────────────────────────────────────────────────────────────────────────
// Hoisted dispatch for `onIOWriterChunk`
// ──────────────────────────────────────────────────────────────────────────

/// Hoisted dispatch for the `onIOWriterChunk` callback (PORTING.md §Dispatch
/// hot-path). Called by `Yield::OnIoWriterChunk` and by the writer's poll
/// callback.
pub(crate) fn on_io_writer_chunk(
    interp: &mut Interpreter,
    child: ChildPtr,
    written: usize,
    err: Option<sys::SystemError>,
) -> Yield {
    use crate::shell::builtin::Builtin;
    use crate::shell::states::{cmd, cond_expr, pipeline};
    match child.tag {
        WriterTag::Builtin => Builtin::on_io_writer_chunk(interp, child.node, err),
        WriterTag::Cmd => cmd::Cmd::on_io_writer_chunk(interp, child.node, written, err),
        WriterTag::CondExpr => {
            cond_expr::CondExpr::on_io_writer_chunk(interp, child.node, written, err)
        }
        WriterTag::Pipeline => {
            pipeline::Pipeline::on_io_writer_chunk(interp, child.node, written, err)
        }
        WriterTag::Subproc(kind) => {
            cmd::Cmd::on_captured_writer_chunk(interp, child.node, kind, written, err)
        }
    }
}
