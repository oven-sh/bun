//! Similar to `IOWriter` but for reading.
//!
//! *NOTE* This type is reference counted via `Rc`; see the `Drop` impl note.

#[cfg(not(windows))]
use core::cell::OnceCell;
use core::cell::{Cell, RefCell};

use bun_io::{BufferedReader, IoEvent, Owner, PollTag, ReadResult};
use bun_sys::{self as sys, Fd};

#[cfg(not(windows))]
use crate::shell::interpreter::is_pollable;
use crate::shell::interpreter::{
    EventLoopHandle, Interpreter, NodeId, ShellInterpreter, ShellInterpreterPtr,
};
use crate::shell::yield_::Yield;

// ──────────────────────────────────────────────────────────────────────────
// ChildPtr
// ──────────────────────────────────────────────────────────────────────────

/// In the NodeId-arena port, listeners are identified by `(NodeId, ReaderTag)`
/// — the node id of the owning Cmd plus a tag saying which builtin impl to
/// dispatch the `on_read_chunk`/`on_reader_done` callback to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct ChildPtr {
    pub node: NodeId,
    pub(crate) tag: ReaderTag,
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum ReaderTag {
    Cat,
}

// PERF: an inline small-vec may be worth it — profile if hot.
type Readers = Vec<ChildPtr>;

// ──────────────────────────────────────────────────────────────────────────
// IOReader
// ──────────────────────────────────────────────────────────────────────────

pub(crate) struct IOReader {
    /// Declared before `file`: the poll is unregistered before the fd is closed.
    reader: BufferedReader,
    #[cfg(not(windows))]
    file: sys::CloseOnDrop,
    /// `None` after EOF if `should_close_on_eof`.
    #[cfg(windows)]
    file: RefCell<Option<sys::CloseOnDrop>>,
    /// Listeners for the in-flight read (see `take_readers`).
    readers: RefCell<Readers>,
    /// The reader is paused until a listener calls `resume()` (see `nobody_ready`).
    paused: Cell<bool>,
    evtloop: EventLoopHandle,
    /// Not for a regular file, for one: epoll refuses it.
    #[cfg(not(windows))]
    is_pollable: OnceCell<bool>,
    #[cfg(windows)]
    is_reading: Cell<bool>,
    /// True after EOF. The Windows reader closes its source at EOF.
    #[cfg(windows)]
    reached_eof: Cell<bool>,
    #[cfg(windows)]
    should_close_on_eof: Cell<bool>,
    /// Backref so async read callbacks can drive `Yield::run`. `None` for root stdin until `set_interp`.
    interp: Cell<Option<ShellInterpreterPtr>>,
}

impl IOReader {
    pub(crate) fn init(
        file: sys::File,
        evtloop: EventLoopHandle,
        interp: Option<ShellInterpreterPtr>,
    ) -> std::rc::Rc<IOReader> {
        let fd = file.fd();
        let this = std::rc::Rc::new(IOReader {
            reader: BufferedReader::init(),
            #[cfg(not(windows))]
            file: file.into(),
            #[cfg(windows)]
            file: RefCell::new(Some(file.into())),
            readers: RefCell::default(),
            paused: Cell::new(false),
            evtloop,
            #[cfg(not(windows))]
            is_pollable: OnceCell::new(),
            #[cfg(windows)]
            is_reading: Cell::new(false),
            #[cfg(windows)]
            reached_eof: Cell::new(false),
            #[cfg(windows)]
            should_close_on_eof: Cell::new(false),
            interp: Cell::new(interp),
        });
        let ptr = std::rc::Rc::as_ptr(&this);
        let owner = Owner::new(PollTag::ShellIoReader, ptr.cast_mut().cast());
        // SAFETY: `owner` points to the heap allocation that holds this reader.
        unsafe { this.reader.set_owner(owner) };
        crate::shell_log!("IOReader(0x{:x}, fd={}) create", ptr as usize, fd);
        this
    }

    /// For a file that no other command shares. Closes it at EOF on Windows, where an open handle blocks renaming its directory.
    pub(crate) fn init_exclusive(
        file: sys::File,
        evtloop: EventLoopHandle,
        interp: Option<ShellInterpreterPtr>,
    ) -> std::rc::Rc<IOReader> {
        let this = Self::init(file, evtloop, interp);
        #[cfg(windows)]
        this.should_close_on_eof.set(true);
        this
    }

    /// `interp` must outlive this reader (it owns the IO struct that holds this `Rc`).
    #[inline]
    pub(crate) fn set_interp(&self, interp: ShellInterpreterPtr) {
        self.interp.set(Some(interp));
    }

    #[inline]
    pub(crate) fn fd(&self) -> Fd {
        #[cfg(not(windows))]
        return self.file.fd();
        #[cfg(windows)]
        return self
            .file
            .borrow()
            .as_ref()
            .map_or(Fd::INVALID, |file| file.fd());
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let readers = self.readers.try_borrow().map_or(0, |it| it.capacity());
        core::mem::size_of::<IOReader>() + readers * core::mem::size_of::<ChildPtr>()
    }

    #[inline]
    fn io_evtloop(&self) -> bun_io::EventLoopHandle {
        self.evtloop.as_event_loop_ctx()
    }

    /// Only does things on windows.
    #[inline]
    fn set_reading(&self, reading: bool) {
        #[cfg(windows)]
        {
            self.is_reading.set(reading);
        }
        let _ = reading;
    }

    /// Idempotent function to start the reading. The caller's trampoline is on the stack,
    /// so a failure to start is returned as a continuation (see `finish_listeners`).
    pub(crate) fn start(self: &std::rc::Rc<Self>) -> Yield {
        #[cfg(windows)]
        if self.reached_eof.get() {
            return Yield::OnIoReaderDone(std::rc::Rc::clone(self), None);
        }
        self.paused.set(false);
        #[cfg(not(windows))]
        if !*(self.is_pollable).get_or_init(|| is_pollable(self.fd())) {
            return Yield::ReadFile(std::rc::Rc::clone(self));
        }
        match self.start_impl() {
            Ok(()) => Yield::suspended(),
            Err(e) => {
                self.set_reading(false);
                Yield::OnIoReaderDone(std::rc::Rc::clone(self), Some(e))
            }
        }
    }

    /// Reads without a poll until EOF, or until the listeners have to write what they got.
    #[cfg(not(windows))]
    pub(crate) fn read_file(&self, interp: &ShellInterpreter) -> Yield {
        let ev = self.io_evtloop();
        // The last read may have ended or failed.
        self.reader.reset();
        let file = sys::MaybeOwnedFile::Borrowed(self.fd());
        if let Err(err) = self.reader.start(ev, file, false) {
            return self.finish_listeners(interp, Some(&err));
        }
        let mut next = Yield::suspended();
        let result = self.reader.read_chunks(ev, None, |chunk, state| {
            let only_reader = match self.readers.borrow().as_slice() {
                [reader] => Some(*reader),
                _ => None,
            };
            let Some(reader) = only_reader else {
                return self.on_read_chunk(interp, &chunk, state);
            };
            // Returned and not run here, so that the chunks of many commands don't nest `Yield::run` calls.
            next =
                interp.with_mut(|interp| dispatch_read_chunk(reader, &chunk, &mut false, interp));
            self.reads_on(interp, state)
        });
        let done = match &result {
            ReadResult::Pending => return next,
            ReadResult::Done => self.finish_listeners(interp, None),
            ReadResult::Err(err) => self.finish_listeners(interp, Some(err)),
        };
        // A listener that still writes goes on when it has written.
        match next {
            Yield::Suspended | Yield::Done => done,
            next => next,
        }
    }

    #[cfg(not(windows))]
    fn start_impl(&self) -> sys::Result<()> {
        let r = &self.reader;
        let _ = r.unpause();
        // After a read finishes, the one-shot poll has fired but is still registered,
        // so checking `is_registered()` would skip the read a later listener needs.
        if r.has_pending_read() {
            return Ok(());
        }
        let file = sys::MaybeOwnedFile::Borrowed(self.fd());
        match r.start(self.io_evtloop(), file, true)? {
            ReadResult::Err(err) => Err(err),
            ReadResult::Pending | ReadResult::Done => Ok(()),
        }
    }

    #[cfg(windows)]
    fn start_impl(&self) -> sys::Result<()> {
        if self.is_reading.replace(true) {
            return Ok(());
        }
        if self.reader.has_source() {
            return self.reader.start_with_current_source();
        }
        let file = sys::MaybeOwnedFile::Borrowed(self.fd());
        self.reader.start_as_file(self.io_evtloop(), file)
    }

    /// A listener has written the chunks it got. Reads on if the reader was paused for that.
    pub(crate) fn resume(self: &std::rc::Rc<Self>) -> Yield {
        if !self.paused.get() {
            return Yield::suspended();
        }
        self.start()
    }

    /// Every listener, if one is left, still writes the chunks it got. Reading on would queue input without bound.
    fn nobody_ready(&self, interp: &ShellInterpreter) -> bool {
        let readers = self.readers.borrow();
        readers.is_empty()
            || interp.with_mut(|interp| readers.iter().all(|r| awaits_write(*r, interp)))
    }

    /// Only adds if not already present.
    pub(crate) fn add_reader(&self, reader: ChildPtr) {
        let mut readers = self.readers.borrow_mut();
        if !readers.contains(&reader) {
            readers.push(reader);
        }
    }

    /// Unregister a listener; no-op if it was never added.
    pub(crate) fn remove_reader(&self, reader: ChildPtr) {
        let mut readers = self.readers.borrow_mut();
        if let Some(idx) = readers.iter().position(|r| *r == reader) {
            readers.swap_remove(idx);
        }
    }

    /// A listener may drop every other `Rc`.
    pub(crate) fn on_io(self: &std::rc::Rc<Self>, event: IoEvent) {
        // Not the end of the input: the script stops here, and `ShellInterpreter::drop` frees its commands.
        #[cfg(windows)]
        if let IoEvent::Read(bun_io::pipe_reader::ReadEvent::VmTeardown) = event {
            return self.reader.deinit();
        }
        let Some(interp) = self.interp.get() else {
            return;
        };
        // SAFETY: the interpreter owns this reader.
        let interp = unsafe { interp.get() };
        let result = self
            .reader
            .read_chunks(self.io_evtloop(), Some(event), |chunk, state| {
                self.on_read_chunk(interp, &chunk, state)
            });
        match result {
            ReadResult::Pending => {}
            ReadResult::Done => self.on_reader_done(interp),
            ReadResult::Err(err) => self.on_reader_error(interp, &err),
        }
    }

    fn on_read_chunk(
        &self,
        interp: &ShellInterpreter,
        chunk: &[u8],
        has_more: bun_io::ReadState,
    ) -> bool {
        self.set_reading(false);
        let mut i = 0usize;
        loop {
            // Copied out: the listener may call `add_reader`/`remove_reader`.
            let Some(&r) = self.readers.borrow().get(i) else {
                break;
            };
            let mut remove = false;
            interp.resume(|interp| dispatch_read_chunk(r, chunk, &mut remove, interp));
            if remove {
                self.readers.borrow_mut().swap_remove(i);
            } else {
                i += 1;
            }
        }
        self.reads_on(interp, has_more)
    }

    /// Whether to read on after a chunk.
    fn reads_on(&self, interp: &ShellInterpreter, has_more: bun_io::ReadState) -> bool {
        let should_continue = has_more != bun_io::ReadState::Eof;
        if should_continue && self.nobody_ready(interp) {
            self.paused.set(true);
            self.reader.pause();
            return false;
        }
        if should_continue {
            // The caller re-arms after we return (on posix, based on the `bool` below).
            self.set_reading(true);
        }
        should_continue
    }

    fn on_reader_error(&self, interp: &ShellInterpreter, err: &sys::Error) {
        self.set_reading(false);
        for r in self.take_readers() {
            // Re-derive a fresh SystemError per callee (see
            // IOWriter.on_error note).
            let ee = err.to_shell_system_error();
            dispatch_reader_done(r, Some(ee), interp).run(interp);
        }
    }

    fn on_reader_done(&self, interp: &ShellInterpreter) {
        self.set_reading(false);
        // Set this before notifying listeners, because a notification can start the next `cat`.
        #[cfg(windows)]
        {
            self.reached_eof.set(true);
            if self.should_close_on_eof.get() {
                self.file.take();
            }
        }
        for r in self.take_readers() {
            dispatch_reader_done(r, None, interp).run(interp);
        }
    }

    /// Reports EOF (`None`) or an error to the listeners for `start()`. Returns the last
    /// continuation instead of running it, so consecutive `cat`s don't nest `Yield::run` calls.
    pub(crate) fn finish_listeners(
        &self,
        interp: &ShellInterpreter,
        err: Option<&sys::Error>,
    ) -> Yield {
        let mut readers = self.take_readers();
        let last = readers.pop();
        let done = |r| dispatch_reader_done(r, err.map(sys::Error::to_shell_system_error), interp);
        for r in readers {
            done(r).run(interp);
        }
        match last {
            Some(r) => done(r),
            None => Yield::suspended(),
        }
    }

    /// Removes and returns the finished read's listeners. The next read would notify a
    /// stale entry again, and by then its `NodeId` may be recycled.
    fn take_readers(&self) -> Readers {
        self.readers.take()
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Hoisted dispatch (NodeId-arena port of `IOReaderChildPtr.onReadChunk` /
// `.onReaderDone`)
// ──────────────────────────────────────────────────────────────────────────

fn dispatch_read_chunk(
    child: ChildPtr,
    chunk: &[u8],
    remove: &mut bool,
    interp: &mut Interpreter,
) -> Yield {
    match child.tag {
        ReaderTag::Cat => {
            crate::shell::builtins::cat::Cat::on_io_reader_chunk(interp, child.node, chunk, remove)
        }
    }
}

fn awaits_write(child: ChildPtr, interp: &Interpreter) -> bool {
    match child.tag {
        ReaderTag::Cat => crate::shell::builtins::cat::Cat::awaits_write(interp, child.node),
    }
}

fn dispatch_reader_done(
    child: ChildPtr,
    err: Option<sys::SystemError>,
    interp: &ShellInterpreter,
) -> Yield {
    interp.with_mut(|interp| match child.tag {
        ReaderTag::Cat => {
            crate::shell::builtins::cat::Cat::on_io_reader_done(interp, child.node, err)
        }
    })
}
