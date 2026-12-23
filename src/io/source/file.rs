use core::cell::Cell;
use core::sync::atomic::{AtomicBool, Ordering};
use std::rc::Rc;
use std::sync::Arc;

use bun_core::vec::BorrowedCursor;
use bun_iocp::blocking::{self, CancelToken};
use bun_iocp::{Port, Request};
use bun_ptr::{CellExt as _, OptionCellExt as _};
use bun_sys::windows::{self as w, NTSTATUS, Win32Error, named_pipe};
use bun_sys::{self as sys, E, Fd, FdExt as _, Tag};

use super::state::{HasSourceState, SourceState};
use crate::Closer;
use crate::pipe_reader::ReadEvent;
use crate::pipe_writer::WriteEvent;

struct OwnedFd {
    fd: Fd,
    /// Closing the last handle to a device can block.
    is_only_handle: bool,
}

impl Drop for OwnedFd {
    fn drop(&mut self) {
        if self.is_only_handle {
            Closer::close(sys::File::from_fd(self.fd));
        } else {
            self.fd.close();
        }
    }
}

/// A disk file, which is read and written on the thread of the loop, or a device, whose I/O can block indefinitely.
pub(crate) struct File(Rc<Inner>);

struct Inner {
    state: SourceState,
    fd: Arc<OwnedFd>,
    is_on_disk: bool,
    /// `None` uses the current file position.
    offset: Cell<Option<u64>>,
    inflight_read: Cell<Option<(Request, Option<CancelToken>)>>,
    /// The flag cancels the write if it has not started.
    inflight_write: Cell<Option<(Request, Arc<AtomicBool>)>>,
}

impl File {
    pub(super) fn new(port: &Rc<Port>, file: sys::File, is_only_handle: bool) -> File {
        let fd = file.into_raw();
        let state = SourceState::new(port);
        state.use_large_buffer();
        File(Rc::new(Inner {
            state,
            fd: Arc::new(OwnedFd { fd, is_only_handle }),
            is_on_disk: w::GetFileType(fd.native()) == w::FILE_TYPE_DISK,
            offset: Cell::new(None),
            inflight_read: Cell::new(None),
            inflight_write: Cell::new(None),
        }))
    }

    pub(super) fn state(&self) -> &SourceState {
        &self.0.state
    }

    pub(super) fn is_on_disk(&self) -> bool {
        self.0.is_on_disk
    }

    pub(super) fn stat(&self) -> Option<sys::Stat> {
        sys::fstat(self.0.fd.fd).ok()
    }

    pub(super) fn set_offset(&self, offset: u64) {
        self.0.offset.set(Some(offset));
    }

    pub(super) fn read(&self, max_len: usize) {
        self.0.state.set_read_limit(Some(max_len));
        self.0.maybe_start_read();
    }

    pub(super) fn read_sync(&self, buf: BorrowedCursor<'_, u8>) -> sys::Result<usize> {
        self.0.read_sync(buf)
    }

    pub(super) fn pause(&self) {
        self.0.state.set_read_limit(None);
    }

    pub(super) fn write(&self, buffer: Vec<u8>) {
        // A strong reference: the write outlives `self` and keeps the loop alive.
        let this = Rc::clone(&self.0);
        let callback = move |(buffer, result): (Vec<u8>, sys::Result<()>)| {
            this.inflight_write.take();
            this.report_write(match result {
                Ok(()) => WriteEvent::Wrote(buffer),
                Err(err) => WriteEvent::Err(err),
            });
        };
        let (request, completer) = Request::with_completer(&self.0.state.port, callback);
        let fd = Arc::clone(&self.0.fd);
        let is_cancelled = Arc::new(AtomicBool::new(false));
        let is_job_cancelled = Arc::clone(&is_cancelled);
        blocking::spawn(move || {
            let result = if is_job_cancelled.load(Ordering::SeqCst) {
                Err(sys::Error::from_code(E::ECANCELED, Tag::write))
            } else {
                sys::File::borrow(&fd.fd).write_all(&buffer)
            };
            drop(fd);
            completer.complete((buffer, result));
        });
        self.0.inflight_write.set(Some((request, is_cancelled)));
        self.0.state.set_writing(true);
    }

    pub(super) fn write_sync(&self, bytes: &mut &[u8]) -> sys::Result<()> {
        sys::File::borrow(&self.0.fd.fd).write_all_advancing(bytes)
    }

    pub(super) fn cancel_unstarted_write(&self) {
        self.0.inflight_write.with_taken(|inflight| {
            if let Some((_, is_cancelled)) = inflight {
                is_cancelled.store(true, Ordering::SeqCst);
            }
        });
    }
}

impl Drop for File {
    fn drop(&mut self) {
        self.pause();
        if let Some((_, Some(cancel_token))) = self.0.inflight_read.take() {
            cancel_token.cancel();
        }
    }
}

impl HasSourceState for Inner {
    fn state(&self) -> &SourceState {
        &self.state
    }
}

impl Inner {
    fn advance_offset(&self, len: usize) {
        self.offset.update(|offset| Some(offset? + len as u64));
    }

    fn read_sync(&self, buf: BorrowedCursor<'_, u8>) -> sys::Result<usize> {
        let result = match self.offset.get() {
            Some(offset) => sys::pread_buf(self.fd.fd, buf, offset as i64),
            None => sys::read_buf(self.fd.fd, buf),
        };
        result
            .inspect(|&len| self.advance_offset(len))
            .map_err(|err| sys::Error::from_code(err.get_errno(), Tag::read))
    }

    fn maybe_start_read(self: &Rc<Self>) {
        let Some(max_len) = self.state.read_limit() else {
            return;
        };
        if self.inflight_read.is_some() {
            return;
        }
        let this = Rc::downgrade(self);
        if self.is_on_disk || self.state.has_buffered_event() {
            let request = Request::defer(&self.state.port, move || {
                let Some(this) = this.upgrade() else { return };
                this.inflight_read.take();
                if this.is_on_disk
                    && let Some(max_len) = this.state.read_limit()
                {
                    let event = this.state.read_with(max_len, |buf| this.read_sync(buf));
                    this.state.buffer_event(event);
                }
                this.report_read();
            });
            return self.inflight_read.set(Some((request, None)));
        }
        let (request, completer) =
            Request::with_completer(&self.state.port, move |event: ReadEvent| {
                let Some(this) = this.upgrade() else { return };
                this.inflight_read.take();
                if let ReadEvent::Data(data) = &event {
                    this.advance_offset(data.len());
                }
                this.state.buffer_event(event);
                this.report_read();
            });
        let fd = Arc::clone(&self.fd);
        let worker_token = CancelToken::default();
        let buffer = self.state.acquire_buffer(max_len);
        let offset = self.offset.get();
        let cancel_token = worker_token.clone();
        blocking::spawn(move || {
            let interrupt = worker_token.interrupt();
            let event = worker_token.run(|| read_device(fd.fd, buffer, max_len, offset, interrupt));
            drop(fd);
            completer.complete(event.unwrap_or(ReadEvent::Eof));
        });
        self.inflight_read.set(Some((request, Some(cancel_token))));
    }
}

fn read_device(
    fd: Fd,
    mut buffer: Vec<u8>,
    max_len: usize,
    offset: Option<u64>,
    interrupt: &w::Interrupt,
) -> ReadEvent {
    let offset = offset.map(|offset| offset as i64);
    loop {
        match named_pipe::read_device(fd.native(), &mut buffer, max_len, offset, interrupt) {
            Ok(_) if !buffer.is_empty() => return ReadEvent::Data(buffer),
            Err(NTSTATUS::PIPE_EMPTY) if named_pipe::set_blocking(fd.native()).is_ok() => {}
            Err(NTSTATUS::PIPE_EMPTY) => {
                return ReadEvent::Err(sys::Error::from_code(E::EAGAIN, Tag::read));
            }
            Ok(_) | Err(NTSTATUS::END_OF_FILE | NTSTATUS::PIPE_BROKEN) => return ReadEvent::Eof,
            Err(NTSTATUS::ACCESS_DENIED) => {
                return ReadEvent::Err(sys::Error::from_code(E::EBADF, Tag::read));
            }
            Err(status) => {
                let err = Win32Error::from_ntstatus(status);
                return ReadEvent::Err(sys::Error::from_win32(err, Tag::read));
            }
        }
    }
}
