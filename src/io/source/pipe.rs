use core::cell::{Cell, OnceCell};
use core::time::Duration;
use std::os::windows::io::OwnedHandle;
use std::rc::{Rc, Weak};
use std::sync::Arc;

use bun_iocp::blocking::{self, CancelToken};
use bun_iocp::{Completion, Handle, OverlappedFile, Port, Request};
use bun_ptr::{CellExt as _, OptionCellExt as _};
use bun_sys::windows::named_pipe::{self, Kind};
use bun_sys::windows::{
    self as w, NT_ERROR, NTSTATUS, PipeReaders, Win32Error, Win32ErrorExt as _,
};
use bun_sys::{self as sys, E, Fd, Tag};

use super::Payload;
use super::state::{HasSourceState, LARGE_READ_SIZE, SourceState, compute_buffer_size};
use crate::pipe_reader::ReadEvent;
use crate::pipe_writer::WriteEvent;

/// Exceeds a pipe's quota, so that `try_read` can drain a full pipe.
const MAX_DRAIN_LEN: usize = 256 * 1024;

/// A full pipe plus a write blocked on it. Fewer reads mean less contention with the writer.
const STREAM_READ_SIZE: usize = 2 * LARGE_READ_SIZE;

const MAX_READS_PER_EVENT: usize = 32;

/// A follow-up read that returns less has caught up with the writer, so more reads would only contend with it.
const SHORT_READ_THRESHOLD: usize = 8 * 1024;

/// libuv's `eof_timeout`.
const EOF_TIMEOUT: Duration = Duration::from_millis(50);

#[derive(Copy, Clone, PartialEq, Eq)]
enum EofTimer {
    Off,
    Running,
    /// A read was requested during this period, so another period follows.
    Restarted,
    Expired,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum FillMode {
    Drain,
    StopOnShortRead,
}

/// One end of a pipe, used by a reader, a writer or both. Closed when the last clone is dropped.
#[derive(Clone)]
pub struct Pipe(Rc<Inner>);

enum IoMode {
    Overlapped(Rc<OverlappedFile>),
    Synchronous,
    NotAPipe,
}

struct InflightRequest {
    request: Request,
    /// Set if the I/O runs on a blocking thread.
    cancel_guard: Option<CancelOnDrop>,
}

struct CancelOnDrop(CancelToken);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

impl From<Request> for InflightRequest {
    fn from(request: Request) -> Self {
        InflightRequest {
            request,
            cancel_guard: None,
        }
    }
}

impl InflightRequest {
    fn cancel(&self) {
        match &self.cancel_guard {
            Some(cancel_guard) => cancel_guard.0.cancel(),
            None => self.request.cancel(),
        }
    }
}

struct Inner {
    state: SourceState,
    handle: Arc<Handle>,
    max_transfer_len: usize,
    /// Set lazily for a reader: on a synchronous handle the query blocks behind a pending read.
    io_mode: OnceCell<IoMode>,
    /// Others may read this end too, so data is consumed only when the reader is known to want it.
    is_input_shared: Cell<bool>,
    /// `None` for an end that is known to be overlapped.
    readers: Option<Arc<PipeReaders>>,
    is_last_read_large: Cell<bool>,
    /// The last read left data behind, or filled its buffer.
    has_unread_data: Cell<bool>,
    should_drain_eagerly: Cell<bool>,
    inflight_read: Cell<Option<InflightRequest>>,
    inflight_write: Cell<Option<InflightRequest>>,
    /// Where the write in flight began in its buffer. `None` unless it is overlapped and owns the buffer.
    owned_write_offset: Cell<Option<usize>>,
    eof_timer: Cell<EofTimer>,
    /// The flush, and then the timer.
    inflight_shutdown: Cell<Option<Request>>,
}

/// When a read on a synchronous handle consumes data.
#[derive(Copy, Clone, PartialEq, Eq)]
enum ConsumeMode {
    Immediate,
    /// After a zero-byte read has reported data.
    WaitReadable,
}

impl Pipe {
    fn new(
        port: &Rc<Port>,
        handle: Arc<Handle>,
        max_transfer_len: usize,
        readers: Option<Arc<PipeReaders>>,
    ) -> Pipe {
        Pipe(Rc::new(Inner {
            state: SourceState::new(port),
            handle,
            max_transfer_len,
            io_mode: OnceCell::new(),
            is_input_shared: Cell::new(readers.is_some()),
            readers,
            is_last_read_large: Cell::new(false),
            has_unread_data: Cell::new(false),
            should_drain_eagerly: Cell::new(false),
            inflight_read: Cell::new(None),
            inflight_write: Cell::new(None),
            owned_write_offset: Cell::new(None),
            eof_timer: Cell::new(EofTimer::Off),
            inflight_shutdown: Cell::new(None),
        }))
    }

    /// For an end that this process opened for overlapped I/O and shares with no other process.
    pub fn new_exclusive(port: &Rc<Port>, end: impl Into<sys::File>) -> Pipe {
        let handle = Handle::new(end.into().into_raw());
        Pipe::from_exclusive_file(
            Rc::new(OverlappedFile::new_exclusive(port, handle)),
            usize::MAX,
        )
    }

    /// Like `new_exclusive`, for a client end, whose server may be on another machine.
    pub(super) fn new_client(port: &Rc<Port>, end: OwnedHandle) -> Pipe {
        let handle = Handle::from_owned(end);
        let max_transfer_len = named_pipe::max_transfer_len(handle.raw());
        Pipe::from_exclusive_file(
            Rc::new(OverlappedFile::new_exclusive(port, handle)),
            max_transfer_len,
        )
    }

    pub(super) fn from_exclusive_file(file: Rc<OverlappedFile>, max_transfer_len: usize) -> Pipe {
        let pipe = Pipe::new(
            file.port(),
            Arc::clone(file.handle()),
            max_transfer_len,
            None,
        );
        file.set_max_write_len(max_transfer_len);
        pipe.0.io_mode.get_or_init(|| IoMode::Overlapped(file));
        pipe
    }

    /// For an end of unknown origin, which may be a socket.
    pub(super) fn open_for_reading(port: &Rc<Port>, end: sys::File) -> Pipe {
        let handle = end.fd().native();
        let kind = named_pipe::is_idle(handle).then(|| named_pipe::kind(handle));
        let pipe = Pipe::new_shared(port, end.into_raw(), kind);
        pipe.0.readers.iter().for_each(|it| it.add_stream_reader());
        pipe
    }

    /// For an end of unknown origin whose first write has to start immediately. It is returned if it is not a pipe.
    pub(super) fn open(port: &Rc<Port>, end: sys::File) -> Result<Pipe, sys::File> {
        match named_pipe::kind(end.fd().native()) {
            Kind::NotAPipe => Err(end),
            kind => Ok(Pipe::new_shared(port, end.into_raw(), Some(kind))),
        }
    }

    /// For an end of unknown origin whose first write has to start immediately. On `Ok` it owns `fd`, unless that is stdio.
    pub fn open_duplex(port: &Rc<Port>, fd: Fd) -> sys::Result<Pipe> {
        let handle = fd.native();
        let kind = match w::GetFileType(handle) {
            w::FILE_TYPE_PIPE => named_pipe::kind(handle),
            _ => Kind::NotAPipe,
        };
        if kind == Kind::NotAPipe {
            return Err(sys::Error::from_code(E::ENOTSOCK, Tag::open));
        }
        let owned_fd = match fd.stdio_tag() {
            Some(_) => sys::dup(fd)?,
            None => fd,
        };
        Ok(Pipe::new_shared(port, owned_fd, Some(kind)))
    }

    fn new_shared(port: &Rc<Port>, fd: Fd, kind: Option<Kind>) -> Pipe {
        let max_transfer_len = named_pipe::max_transfer_len(fd.native());
        let readers = PipeReaders::of(fd);
        let pipe = Pipe::new(port, Handle::new(fd), max_transfer_len, Some(readers));
        if let Some(kind) = kind {
            pipe.0.init_io_mode(kind);
        }
        pipe
    }

    /// For an end with no other user. At exit, a pending write then lasts until the handle is closed, not until its thread ends.
    pub fn set_exclusive(&self) {
        if let Some(IoMode::Overlapped(file)) = self.0.io_mode.get() {
            file.set_exclusive();
        }
    }

    /// For an end with no other reader.
    pub fn enable_read_ahead(&self) {
        self.0.is_input_shared.set(false);
    }

    /// The unread part of a pending write is lost when the writer exits.
    pub fn enable_eager_drain(&self) {
        self.0.should_drain_eagerly.set(true);
    }

    pub fn peer_process_id(&self) -> Option<u32> {
        named_pipe::peer_process_id(self.0.handle.raw())
    }

    /// Sets whether a read keeps the loop alive. A write always does.
    pub fn update_ref(&self, value: bool) {
        self.0.state.update_ref(value);
    }

    pub(super) fn state(&self) -> &SourceState {
        &self.0.state
    }

    pub(super) fn read(&self, max_len: usize) {
        self.0
            .state
            .set_read_limit(Some(max_len.min(self.0.max_transfer_len)));
        self.0.restart_eof_timer();
        self.0.maybe_start_read(ConsumeMode::WaitReadable);
    }

    pub(super) fn continue_read(&self, max_len: usize) {
        self.0
            .state
            .set_read_limit(Some(max_len.min(self.0.max_transfer_len)));
        self.0.restart_eof_timer();
        self.0.maybe_start_read(ConsumeMode::Immediate);
    }

    pub(super) fn pause(&self) {
        self.0.state.set_read_limit(None);
        if self.0.is_input_shared.get() {
            self.0.cancel_read();
        }
    }

    pub(super) fn try_read(&self) -> Option<ReadEvent> {
        let this = &self.0;
        if this.is_input_shared.get() || !matches!(this.io_mode.get(), Some(IoMode::Overlapped(_)))
        {
            return None;
        }
        let mut data = match this
            .inflight_read
            .take()
            .map(|inflight| inflight.request.try_take_completion())
        {
            Some(Ok(completion)) => completion.buffer,
            // The pipe is empty. If the read is cancelled, a concurrent write above the quota succeeds with 0 bytes.
            Some(Err(request)) if request.is_pending_io() => {
                this.inflight_read.set(Some(request.into()));
                return None;
            }
            // A deferred callback, whose event is returned below or recurs on the next read.
            Some(Err(_)) | None => Vec::new(),
        };
        if !this.state.has_buffered_event() {
            this.update_read_size(&data);
            if data.is_empty() {
                this.state.reuse_buffer(core::mem::take(&mut data));
            }
            let target_len = data.len() + MAX_DRAIN_LEN;
            this.fill_buffer(&mut data, target_len, FillMode::Drain);
            if data.is_empty() {
                this.maybe_start_read(ConsumeMode::WaitReadable);
                return None;
            }
            this.state.buffer_event(ReadEvent::Data(data));
        }
        this.state.take_buffered_event()
    }

    pub(super) fn stop_reading(&self) {
        self.0.state.set_read_limit(None);
        self.0.inflight_read.take();
    }

    pub(super) fn write(&self, payload: Payload) -> sys::Result<()> {
        debug_assert!(self.0.inflight_write.is_none());
        self.0.start_write(payload, 0)
    }

    pub(super) fn try_write(&self, buffer: Vec<u8>) -> sys::Result<Option<Vec<u8>>> {
        let this = &self.0;
        let Some(IoMode::Overlapped(file)) = this.io_mode.get() else {
            return self.write(Payload::Owned(buffer)).map(|()| None);
        };
        this.owned_write_offset.set(Some(0));
        match file.try_write(buffer, this.make_owned_write_callback(0)) {
            Ok(request) => this.set_inflight_write(request.into()),
            Err(completion) if NT_ERROR(completion.status) => {
                return Err(map_write_error(completion.status));
            }
            Err(completion) if completion.transferred >= completion.buffer.len() => {
                return Ok(Some(completion.buffer));
            }
            Err(completion) => {
                this.start_write(Payload::Owned(completion.buffer), completion.transferred)?
            }
        }
        Ok(None)
    }

    /// Takes back a write that completed synchronously, so it is not reported, and returns its buffer. `None` if an event is yet to come: for a write that is still under way, which may be that of the bytes that the first one left, or for one that failed.
    pub(super) fn finish_sync_write(&self) -> Option<Vec<u8>> {
        let this = &self.0;
        loop {
            let offset = this.owned_write_offset.get()?;
            let inflight = this.inflight_write.take()?;
            let completion = match inflight.request.take_sync_completion() {
                Ok(completion) => completion,
                Err(request) => {
                    this.inflight_write.set(Some(request.into()));
                    return None;
                }
            };
            this.state.set_writing(false);
            if NT_ERROR(completion.status) {
                this.report_write_error_later(map_write_error(completion.status));
                return None;
            }
            let offset = offset + completion.transferred;
            if offset >= completion.buffer.len() {
                return Some(completion.buffer);
            }
            if completion.transferred == 0 && named_pipe::set_blocking(this.handle.raw()).is_err() {
                this.report_write_error_later(map_write_error(NTSTATUS::RETRY));
                return None;
            }
            if let Err(err) = this.start_write(Payload::Owned(completion.buffer), offset) {
                this.report_write_error_later(err);
                return None;
            }
        }
    }

    /// Like `write`, but the event loop also reports a write that fails at once.
    pub(super) fn write_reporting_errors_later(&self, payload: Payload) {
        if let Err(err) = self.write(payload) {
            self.0.report_write_error_later(err);
        }
    }

    /// A pipe has no half-close. Like `uv_shutdown`, this waits for the peer to read what was written, and reports `Eof` to the reader once there has been no input for `EOF_TIMEOUT`.
    pub(super) fn shutdown(&self) {
        let this = &self.0;
        debug_assert!(this.inflight_write.is_none());
        let weak = Rc::downgrade(this);
        let on_flushed = move |_| {
            if let Some(this) = weak.upgrade() {
                this.start_eof_timer();
            }
        };
        // A synchronous handle serializes I/O, so a flush would block behind the pending read.
        if let Some(IoMode::Overlapped(file)) = this.io_mode.get()
            && let Ok(request) = file.flush_pipe(on_flushed)
        {
            return this.inflight_shutdown.set(Some(request));
        }
        this.start_eof_timer();
    }

    fn is_stdout_or_stderr(&self) -> bool {
        let fd = Fd::from_system(self.0.handle.raw());
        w::is_same_object(fd, Fd::stdout()) || w::is_same_object(fd, Fd::stderr())
    }

    /// A thread that exits finishes a write to a synchronous pipe, or to the output of the process.
    pub(super) fn stop_writing(&self) {
        self.0.state.set_writing(false);
        if let Some(inflight) = self.0.inflight_write.take()
            && self.0.state.port.is_thread_exiting()
            && (inflight.cancel_guard.is_some() || self.is_stdout_or_stderr())
            && inflight.request.detach()
        {
            if let Some(mut cancel_guard) = inflight.cancel_guard {
                cancel_guard.0 = CancelToken::default();
            }
            return;
        }
        self.0.maybe_start_read(ConsumeMode::WaitReadable);
    }
}

fn map_read_error(status: NTSTATUS) -> ReadEvent {
    ReadEvent::Err(match status {
        NTSTATUS::PIPE_BROKEN => return ReadEvent::Eof,
        NTSTATUS::ACCESS_DENIED | NTSTATUS::INVALID_CONNECTION => {
            sys::Error::from_code(E::ENOTCONN, Tag::recv)
        }
        NTSTATUS::RETRY => sys::Error::from_code(E::EAGAIN, Tag::recv),
        status => sys::Error::new(Win32Error::from_ntstatus(status).to_node_errno(), Tag::recv),
    })
}

fn map_write_error(status: NTSTATUS) -> sys::Error {
    match status {
        NTSTATUS::ACCESS_DENIED => sys::Error::from_code(E::EPIPE, Tag::write),
        NTSTATUS::RETRY => sys::Error::from_code(E::EAGAIN, Tag::write),
        status => sys::Error::from_win32(Win32Error::from_ntstatus(status), Tag::write),
    }
}

impl HasSourceState for Inner {
    fn state(&self) -> &SourceState {
        &self.state
    }
}

impl Inner {
    fn init_io_mode(&self, kind: Kind) {
        self.io_mode.get_or_init(|| match kind {
            Kind::Overlapped => {
                let file = OverlappedFile::new_shared(&self.state.port, Arc::clone(&self.handle));
                file.set_max_write_len(self.max_transfer_len);
                IoMode::Overlapped(Rc::new(file))
            }
            Kind::Synchronous => IoMode::Synchronous,
            Kind::NotAPipe => IoMode::NotAPipe,
        });
    }

    // ── reading ──────────────────────────────────────────────────────────

    fn make_read_callback<T>(
        self: &Rc<Self>,
        f: impl FnOnce(Rc<Self>, T) + 'static,
    ) -> impl FnOnce(T) + 'static {
        let this = Rc::downgrade(self);
        move |result| {
            if let Some(this) = Weak::upgrade(&this) {
                this.inflight_read.take();
                f(this, result);
            }
        }
    }

    fn make_deferred_read_callback(
        self: &Rc<Self>,
        f: impl FnOnce(Rc<Self>) + 'static,
    ) -> impl FnOnce() + 'static {
        let callback = self.make_read_callback(|this, ()| f(this));
        move || callback(())
    }

    fn cancel_read(&self) {
        self.inflight_read
            .with_taken(|inflight| inflight.as_ref().map(InflightRequest::cancel));
    }

    fn start_eof_timer(self: &Rc<Self>) {
        if self.eof_timer.get() != EofTimer::Expired {
            self.eof_timer.set(EofTimer::Running);
        }
        let this = Rc::downgrade(self);
        let request = Request::delay(&self.state.port, EOF_TIMEOUT, move || {
            if let Some(this) = this.upgrade() {
                this.on_eof_timer();
            }
        });
        self.inflight_shutdown.set(Some(request));
    }

    fn restart_eof_timer(self: &Rc<Self>) {
        if self.eof_timer.get() == EofTimer::Off {
            return;
        }
        self.eof_timer.set(EofTimer::Restarted);
        if self.inflight_shutdown.is_none() {
            self.start_eof_timer();
        }
    }

    /// With input left to read, the timer stays off until the next read is requested.
    fn on_eof_timer(self: Rc<Self>) {
        self.inflight_shutdown.take();
        if self.state.has_buffered_event() {
            return;
        }
        if self.eof_timer.get() == EofTimer::Restarted {
            return self.start_eof_timer();
        }
        self.eof_timer.set(EofTimer::Expired);
        if self.inflight_read.is_some() {
            // The read can complete first without data, and be followed by another one.
            self.start_eof_timer();
            self.cancel_read();
        } else if self.is_empty() {
            self.report_eof();
        }
    }

    fn is_empty(&self) -> bool {
        !matches!(named_pipe::peek_available(self.handle.raw()), Ok(Some(_)))
    }

    /// Also to a paused reader: the peer sees the end of its input only when the pipe closes.
    fn report_eof(self: Rc<Self>) {
        self.state.buffer_event(ReadEvent::Eof);
        self.state.set_read_limit(Some(0));
        self.report_read();
    }

    fn maybe_start_read(self: &Rc<Self>, mode: ConsumeMode) {
        let Some(max_len) = self.state.read_limit() else {
            return;
        };
        if self.inflight_read.is_some() {
            return;
        }
        if self.state.has_buffered_event() {
            let callback = self.make_deferred_read_callback(Inner::report_read);
            return self.inflight_read.set(Some(
                Request::defer_read_completion(&self.state.port, callback).into(),
            ));
        }
        let handle = self.handle.raw();
        match self.io_mode.get() {
            Some(IoMode::Overlapped(file)) if self.is_input_shared.get() => {
                let callback = self.make_read_callback(Inner::on_readable);
                self.set_inflight_read(file.read(Vec::new(), 0, callback));
                self.defer_read_unless(self.has_unread_data.get());
            }
            Some(IoMode::Overlapped(file)) => {
                self.set_inflight_read(self.read_overlapped(file, max_len));
                self.defer_read_unless(self.has_unread_data.get());
            }
            // A synchronous handle serializes I/O, so the read starts when the write in flight ends.
            Some(IoMode::Synchronous) if self.inflight_write.is_some() => {}
            Some(IoMode::Synchronous)
                if mode == ConsumeMode::Immediate
                    && self.readers.iter().all(|it| it.is_sole_reader(handle)) =>
            {
                match named_pipe::peek_available(handle) {
                    Ok(Some(available)) => self.read_inline(available, max_len),
                    _ => self.spawn_blocking_read(max_len, ConsumeMode::WaitReadable),
                }
            }
            Some(IoMode::Synchronous | IoMode::NotAPipe) | None => {
                self.spawn_blocking_read(max_len, mode)
            }
        }
    }

    fn read_inline(self: &Rc<Self>, available: usize, max_len: usize) {
        // The rest fits in the pipe, so a blocked writer goes on while this chunk is processed.
        let max_len = max_len.min(LARGE_READ_SIZE.max(available.saturating_sub(LARGE_READ_SIZE)));
        let mut buffer = self.state.acquire_buffer_with_hint(available, max_len);
        let result = named_pipe::read(self.handle.raw(), &mut buffer, max_len);
        let had_unread_data = self.has_unread_data.replace(buffer.len() < available);
        self.set_inflight_read(Err(Completion {
            status: result.unwrap_or_else(|status| status),
            transferred: buffer.len(),
            buffer,
        }));
        self.defer_read_unless(had_unread_data);
    }

    /// A reader that has caught up lets timers and other I/O run, however fast the writer refills the pipe.
    fn defer_read_unless(&self, is_behind: bool) {
        if !is_behind {
            self.inflight_read.with_taken(|inflight| {
                inflight
                    .as_ref()
                    .map(|inflight| inflight.request.defer_to_next_iteration())
            });
        }
    }

    fn read_overlapped(
        self: &Rc<Self>,
        file: &OverlappedFile,
        max_len: usize,
    ) -> Result<Request, Completion> {
        let size_hint = if self.is_last_read_large.get() {
            STREAM_READ_SIZE
        } else {
            0
        };
        let max_len = max_len.min(size_hint.max(LARGE_READ_SIZE));
        let callback = self.make_read_callback(Inner::on_read_complete);
        file.read(
            self.state.acquire_buffer_with_hint(size_hint, max_len),
            max_len,
            callback,
        )
    }

    fn set_inflight_read(self: &Rc<Self>, result: Result<Request, Completion>) {
        let request = result.unwrap_or_else(|completion| {
            let has_failed = NT_ERROR(completion.status);
            let callback =
                self.make_deferred_read_callback(|this| this.on_read_complete(completion));
            if has_failed {
                Request::defer(&self.state.port, callback).mark_hangup()
            } else {
                Request::defer_read_completion(&self.state.port, callback)
            }
        });
        self.inflight_read.set(Some(request.into()));
    }

    fn on_readable(self: Rc<Self>, completion: Completion) {
        if NT_ERROR(completion.status) {
            return self.on_read_complete(completion);
        }
        if let Some(max_len) = self.state.read_limit()
            && let Some(IoMode::Overlapped(file)) = self.io_mode.get()
        {
            match self
                .read_overlapped(file, max_len)
                .map(Request::take_sync_completion)
            {
                Ok(Ok(read_completion)) | Err(read_completion) => {
                    self.on_read_complete(read_completion)
                }
                Ok(Err(request)) => self.set_inflight_read(Ok(request)),
            }
        }
    }

    /// A pending read completes on the first write, so this appends the data of later writes. May leave the next read in flight.
    fn fill_buffer(self: &Rc<Self>, buffer: &mut Vec<u8>, target_len: usize, mode: FillMode) {
        let Some(max_len) = self.state.read_limit() else {
            return;
        };
        let Some(IoMode::Overlapped(file)) = self.io_mode.get() else {
            return;
        };
        if self.is_input_shared.get() {
            return;
        }
        let mut read_count = 0;
        let mut last_read_len = SHORT_READ_THRESHOLD;
        while buffer.len() < max_len {
            let result = self.read_overlapped(file, max_len - buffer.len());
            read_count += 1;
            if last_read_len < SHORT_READ_THRESHOLD && mode == FillMode::StopOnShortRead {
                return self.set_inflight_read(result.inspect(Request::defer_to_next_iteration));
            }
            if buffer.len() >= target_len || read_count == MAX_READS_PER_EVENT {
                return self.set_inflight_read(result);
            }
            match result.map(Request::take_sync_completion) {
                Ok(Ok(completion)) if completion.buffer.is_empty() => return,
                Ok(Ok(completion)) => {
                    self.update_read_size(&completion.buffer);
                    buffer.extend_from_slice(&completion.buffer);
                    last_read_len = completion.buffer.len();
                    self.state.reuse_buffer(completion.buffer);
                }
                Ok(Err(request)) => return self.set_inflight_read(Ok(request)),
                Err(completion) => return self.set_inflight_read(Err(completion)),
            }
        }
    }

    fn try_start_bulk_read(self: &Rc<Self>, buffered_len: usize) -> bool {
        if self.should_drain_eagerly.get()
            && let Some(max_len) = self.state.read_limit()
            && let Some(IoMode::Overlapped(file)) = self.io_mode.get()
            && let Ok(Some(available)) = named_pipe::peek_available(self.handle.raw())
        {
            let len = available.min(max_len.saturating_sub(buffered_len));
            if len >= STREAM_READ_SIZE {
                let callback = self.make_read_callback(Inner::on_read_complete);
                self.set_inflight_read(file.read_large(len, callback));
                return true;
            }
        }
        false
    }

    /// Returns whether the read filled its buffer or reached `LARGE_READ_SIZE`, in which case more data is likely.
    fn update_read_size(&self, buffer: &Vec<u8>) -> bool {
        self.is_last_read_large.set(buffer.len() >= LARGE_READ_SIZE);
        let is_full_read =
            !buffer.is_empty() && buffer.len() >= buffer.capacity().min(LARGE_READ_SIZE);
        if is_full_read {
            self.state.use_large_buffer();
        }
        is_full_read
    }

    fn on_read_complete(self: Rc<Self>, completion: Completion) {
        let status = completion.status;
        let mut buffer = completion.buffer;
        let is_full_read = self.update_read_size(&buffer);
        if let Some(IoMode::Overlapped(_)) = self.io_mode.get() {
            self.has_unread_data.set(is_full_read);
        }
        if !buffer.is_empty() {
            if !(is_full_read && self.try_start_bulk_read(buffer.len())) {
                let mode = if self.should_drain_eagerly.get() {
                    FillMode::Drain
                } else {
                    FillMode::StopOnShortRead
                };
                self.fill_buffer(&mut buffer, LARGE_READ_SIZE, mode);
            }
            self.state.buffer_event(ReadEvent::Data(buffer));
            return self.report_read();
        }
        match status {
            NTSTATUS::CANCELLED if self.eof_timer.get() == EofTimer::Expired && self.is_empty() => {
                return self.report_eof();
            }
            NTSTATUS::CANCELLED => {}
            NTSTATUS::PIPE_EMPTY if named_pipe::set_blocking(self.handle.raw()).is_ok() => {}
            status if NT_ERROR(status) => {
                self.state.buffer_event(map_read_error(status));
                return self.report_read();
            }
            _ => {}
        }
        self.state.reuse_buffer(buffer);
        self.maybe_start_read(ConsumeMode::WaitReadable);
    }

    fn spawn_blocking_read(self: &Rc<Self>, max_len: usize, mode: ConsumeMode) {
        let callback = self.make_read_callback(|this, (kind, read): (Kind, BlockingRead)| {
            this.init_io_mode(kind);
            match read {
                BlockingRead::Completed(completion) => {
                    let buffer = &completion.buffer;
                    this.has_unread_data.set(buffer.len() == buffer.capacity());
                    this.on_read_complete(completion);
                }
                BlockingRead::Readable(buffer) => {
                    this.has_unread_data.set(true);
                    this.state.reuse_buffer(buffer);
                    this.maybe_start_read(ConsumeMode::Immediate);
                }
            }
        });
        let (request, completer) = Request::with_completer(&self.state.port, callback);
        let handle = Arc::clone(&self.handle);
        let worker_token = CancelToken::default();
        let buffer = self.state.acquire_buffer(max_len);
        let cancel_token = worker_token.clone();
        let known_kind = self.io_mode.get().map(|mode| match mode {
            IoMode::Overlapped(_) => Kind::Overlapped,
            IoMode::Synchronous => Kind::Synchronous,
            IoMode::NotAPipe => Kind::NotAPipe,
        });
        let is_remote = self.max_transfer_len != usize::MAX;
        let readers = self.readers.clone();
        blocking::spawn(move || {
            let kind = known_kind.unwrap_or_else(|| named_pipe::kind(handle.raw()));
            let read = match kind {
                Kind::Synchronous => {
                    // A reader that waits for the handle goes first, and running JS may be about to pause.
                    let can_consume = || {
                        (is_remote || !readers.iter().any(|it| it.has_concurrent_reader()))
                            && completer.is_port_parked()
                    };
                    read_synchronous(&handle, buffer, max_len, mode, &worker_token, can_consume)
                }
                Kind::Overlapped => BlockingRead::Readable(buffer),
                Kind::NotAPipe => read_socket(&handle, buffer, max_len, &worker_token),
            };
            // Released before completing, so that closing the pipe from the callback takes effect immediately.
            drop(handle);
            completer.complete((kind, read));
        });
        let cancel_guard = Some(CancelOnDrop(cancel_token));
        self.inflight_read.set(Some(InflightRequest {
            request,
            cancel_guard,
        }));
    }

    // ── writing ──────────────────────────────────────────────────────────

    fn make_write_callback<T>(
        self: &Rc<Self>,
        f: impl FnOnce(Rc<Self>, T) + 'static,
    ) -> impl FnOnce(T) + 'static {
        let this = Rc::downgrade(self);
        move |result| {
            if let Some(this) = Weak::upgrade(&this) {
                this.inflight_write.take();
                f(this, result);
            }
        }
    }

    fn start_write(self: &Rc<Self>, payload: Payload, offset: usize) -> sys::Result<()> {
        self.owned_write_offset.set(None);
        let inflight = match self.io_mode.get() {
            Some(IoMode::Overlapped(file)) => self.write_overlapped(file, payload, offset)?.into(),
            Some(IoMode::Synchronous) => self.spawn_blocking_write(payload.into_vec(), offset),
            Some(IoMode::NotAPipe) | None => unreachable!("only for `open_for_reading`"),
        };
        self.set_inflight_write(inflight);
        Ok(())
    }

    /// Takes the place of the write in flight, whose event is the error.
    fn report_write_error_later(self: &Rc<Self>, err: sys::Error) {
        self.owned_write_offset.set(None);
        let callback = self.make_write_callback(|this, err| this.end_write(WriteEvent::Err(err)));
        let request = Request::defer(&self.state.port, move || callback(err));
        self.set_inflight_write(request.into());
    }

    fn set_inflight_write(&self, inflight: InflightRequest) {
        self.inflight_write.set(Some(inflight));
        self.state.set_writing(true);
    }

    fn make_owned_write_callback(
        self: &Rc<Self>,
        offset: usize,
    ) -> impl FnOnce(Completion) + 'static {
        self.make_write_callback(move |this, completion: Completion| {
            let payload = Payload::Owned(completion.buffer);
            this.on_write_complete(payload, offset, completion.status, completion.transferred);
        })
    }

    fn write_overlapped(
        self: &Rc<Self>,
        file: &OverlappedFile,
        payload: Payload,
        offset: usize,
    ) -> sys::Result<Request> {
        let result = match payload {
            Payload::Owned(buffer) => {
                self.owned_write_offset.set(Some(offset));
                file.write(buffer, offset, self.make_owned_write_callback(offset))
            }
            Payload::Shared(bytes) => {
                let payload = Payload::Shared(Rc::clone(&bytes));
                let callback = self.make_write_callback(move |this, completion: Completion| {
                    this.on_write_complete(
                        payload,
                        offset,
                        completion.status,
                        completion.transferred,
                    );
                });
                file.write_shared(bytes, offset, callback)
            }
        };
        result.map_err(|completion| map_write_error(completion.status))
    }

    fn on_write_complete(
        self: Rc<Self>,
        payload: Payload,
        offset: usize,
        status: NTSTATUS,
        written: usize,
    ) {
        let offset = offset + written;
        if NT_ERROR(status) {
            self.end_write(WriteEvent::Err(map_write_error(status)));
        } else if offset >= payload.as_bytes().len() {
            self.end_write(WriteEvent::Wrote(payload.into_spare_buffer()));
        } else if written > 0 || named_pipe::set_blocking(self.handle.raw()).is_ok() {
            self.continue_write(payload, offset);
        } else {
            self.end_write(WriteEvent::Err(map_write_error(NTSTATUS::RETRY)));
        }
    }

    fn continue_write(self: Rc<Self>, payload: Payload, offset: usize) {
        if let Err(err) = self.start_write(payload, offset) {
            self.end_write(WriteEvent::Err(err));
        }
    }

    fn spawn_blocking_write(self: &Rc<Self>, buffer: Vec<u8>, offset: usize) -> InflightRequest {
        let callback = self.make_write_callback(Inner::end_write);
        let (request, completer) = Request::with_completer(&self.state.port, callback);
        let handle = Arc::clone(&self.handle);
        let worker_token = CancelToken::default();
        let cancel_guard = Some(CancelOnDrop(worker_token.clone()));
        // A synchronous handle serializes I/O, so the write would block behind the pending read.
        self.cancel_read();
        blocking::spawn(move || {
            let result = write_synchronous(&handle, &buffer[offset..], &worker_token);
            drop(handle);
            completer.complete(match result {
                Ok(()) => WriteEvent::Wrote(buffer),
                Err(err) => WriteEvent::Err(err),
            });
        });
        InflightRequest {
            request,
            cancel_guard,
        }
    }

    fn end_write(self: Rc<Self>, event: WriteEvent) {
        self.maybe_start_read(ConsumeMode::WaitReadable);
        self.report_write(event);
    }
}

enum BlockingRead {
    Completed(Completion),
    /// Nothing was consumed: the loop thread decides whether the reader still wants the data.
    Readable(Vec<u8>),
}

fn read_socket(
    handle: &Handle,
    mut buffer: Vec<u8>,
    max_len: usize,
    cancel_token: &CancelToken,
) -> BlockingRead {
    let interrupt = cancel_token.interrupt();
    let result = cancel_token
        .run(|| named_pipe::read_device(handle.raw(), &mut buffer, max_len, Some(0), interrupt));
    let status = match result {
        // Unlike a pipe, a socket reports its end as an empty read.
        Some(Ok(_) | Err(NTSTATUS::END_OF_FILE)) if buffer.is_empty() => NTSTATUS::PIPE_BROKEN,
        Some(Ok(status) | Err(status)) => status,
        None => NTSTATUS::CANCELLED,
    };
    BlockingRead::Completed(Completion {
        status,
        transferred: buffer.len(),
        buffer,
    })
}

fn read_synchronous(
    handle: &Handle,
    mut buffer: Vec<u8>,
    max_len: usize,
    mut mode: ConsumeMode,
    cancel_token: &CancelToken,
    can_consume: impl Fn() -> bool,
) -> BlockingRead {
    /// On a remote pipe a zero-byte read returns immediately.
    const MAX_READABLE_WAITS: usize = 3;
    let handle = handle.raw();
    let read_blocking = |buffer: &mut Vec<u8>, max_len| loop {
        if cancel_token.is_cancelled() {
            return Err(NTSTATUS::CANCELLED);
        }
        match named_pipe::read(handle, buffer, max_len) {
            Err(NTSTATUS::PIPE_EMPTY) => {
                named_pipe::set_blocking(handle).map_err(|_| NTSTATUS::RETRY)?;
            }
            result => return result,
        }
    };
    let has_consumed = cancel_token.run(|| {
        for _ in 0..MAX_READABLE_WAITS {
            if mode == ConsumeMode::Immediate
                && let Some(available) = named_pipe::peek_available(handle)?
            {
                let size = compute_buffer_size(available).min(max_len);
                if buffer.capacity() < size {
                    buffer = Vec::with_capacity(size);
                }
                break;
            }
            read_blocking(&mut buffer, 0)?;
            if cancel_token.is_cancelled() || !can_consume() {
                return Ok(false);
            }
            mode = ConsumeMode::Immediate;
        }
        read_blocking(&mut buffer, max_len).map(|_| true)
    });
    let status = match has_consumed {
        Some(Ok(false)) => return BlockingRead::Readable(buffer),
        Some(Ok(true)) => NTSTATUS::SUCCESS,
        Some(Err(status)) => status,
        None => NTSTATUS::CANCELLED,
    };
    BlockingRead::Completed(Completion {
        status,
        transferred: buffer.len(),
        buffer,
    })
}

fn write_synchronous(
    handle: &Handle,
    mut bytes: &[u8],
    cancel_token: &CancelToken,
) -> sys::Result<()> {
    let write_all = || {
        while !bytes.is_empty() {
            if cancel_token.is_cancelled() {
                return Err(NTSTATUS::CANCELLED);
            }
            let written = named_pipe::write(handle.raw(), bytes)?;
            if written == 0 {
                named_pipe::set_blocking(handle.raw()).map_err(|_| NTSTATUS::RETRY)?;
            }
            bytes = &bytes[written..];
        }
        Ok(())
    };
    let result = cancel_token.run(write_all);
    result
        .unwrap_or(Err(NTSTATUS::CANCELLED))
        .map_err(map_write_error)
}
