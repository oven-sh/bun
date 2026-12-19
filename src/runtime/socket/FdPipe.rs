//! The transport of a socket over a descriptor that uSockets cannot own: `new net.Socket({ fd, writable: true })` over a pipe, a terminal, or a socket that is only written to, and on POSIX a pipe that is read from.

use core::cell::Cell;

#[cfg(not(windows))]
use bun_io::{BufferedReader, IoEvent, Owner, PollTag, ReadResult, ReaderFlags};
#[cfg(not(windows))]
use bun_jsc::JsCell;
use bun_jsc::JsResult;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_ptr::{AliasableBox, RefPtr};
use bun_sys::{self as sys, Fd, FdExt as _};
use bun_uws::{SocketOwnerRef, SocketTCP, SocketWithOwner, Transport};

use super::TCPSocket;
#[cfg(not(windows))]
use super::socket_body::Flags;
use crate::dispatch::fold;

/// Writes with `write(2)` at once, in the descriptor's own blocking mode, so what a program wrote before `process.exit()` is out. It keeps no bytes: its socket queues what a full pipe refused.
pub(crate) struct FdPipe {
    handle: bun_uws::TransportHandle,
    fd: Fd,
    /// `None` once closed.
    socket: SocketOwnerRef<TCPSocket, false>,
    is_shutdown: Cell<bool>,
    rejected_send_error: Cell<i32>,
    /// `None` once it is in the queue, as the task that closes and frees `self`.
    owner: Cell<Option<AliasableBox<Self>>>,
    /// In no uSockets group, so the context that opened it closes it through this when it stops.
    abort_handle: bun_jsc::AbortHandleOf<Self>,
    /// Forced: the kernel keeps a fired poll for as long as the file is open, and `close` leaves stdout open.
    #[cfg(not(windows))]
    poll: JsCell<Option<bun_io::OwnedFilePoll<true>>>,
    /// `Some` for a pipe that node:net reads.
    #[cfg(not(windows))]
    reads: Option<Box<ReadSide>>,
}

/// What node:net's private `$fdPipe` asks of the `FdPipe` that takes the descriptor.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    WriteOnly = 1,
    Reads = 2,
}

impl Mode {
    pub(crate) fn from_js(value: bun_jsc::JSValue) -> Option<Self> {
        let mode = value.is_int32().then(|| value.as_int32())?;
        [Self::WriteOnly, Self::Reads]
            .into_iter()
            .find(|known| *known as i32 == mode)
    }
}

/// kqueue doesn't reliably report a FIFO's readiness on macOS, and the write could wait forever.
#[cfg(not(windows))]
const WAITS_UNTIL_WRITABLE: bool = cfg!(target_os = "linux");

/// The reader of a pipe. It never closes the descriptor and never holds the loop: the socket's `poll_ref` does.
#[cfg(not(windows))]
struct ReadSide {
    reader: BufferedReader,
    /// Opened `O_RDONLY`.
    is_read_only: bool,
    /// The errno of a read, which the socket closes with.
    error: Cell<i32>,
    /// What `poll` watches: epoll takes a descriptor once, and the reader has `fd`.
    write_poll_fd: Cell<Option<sys::File>>,
}

#[cfg(not(windows))]
impl ReadSide {
    /// `ENOTCONN` for a write end, as from libuv's `uv_read_start`.
    fn new(fd: Fd) -> Result<Box<Self>, sys::SystemErrno> {
        let status = sys::get_fcntl_flags(fd).map_err(sys::SystemErrno::from)? as i32;
        let access = status & libc::O_ACCMODE;
        if access == libc::O_WRONLY {
            return Err(sys::SystemErrno::ENOTCONN);
        }
        let is_read_only = access == libc::O_RDONLY;
        let mut is_non_blocking = status & libc::O_NONBLOCK != 0;
        // Like `uv_pipe_open`: a blocking read waits for good if another reader took the bytes first, and a blocking write that the pipe has no room for waits for the reader, which is this thread. Where the loop cannot wait for room, the write has to block to complete.
        if !is_non_blocking && (is_read_only || WAITS_UNTIL_WRITABLE) {
            sys::set_nonblocking(fd).map_err(sys::SystemErrno::from)?;
            is_non_blocking = true;
        }
        let reader = BufferedReader::init();
        if is_non_blocking {
            reader.update_flags(|f| f.insert(ReaderFlags::NONBLOCKING));
        }
        reader.update_ref(false);
        Ok(Box::new(Self {
            reader,
            is_read_only,
            error: Cell::new(0),
            write_poll_fd: Cell::new(None),
        }))
    }

    /// Waits for `fd` to be readable, unless `paused`.
    ///
    /// # Safety
    /// `pipe` holds `self` and stays where it is until it drops.
    unsafe fn start(
        &self,
        fd: Fd,
        pipe: *mut FdPipe,
        paused: bool,
    ) -> Result<(), sys::SystemErrno> {
        // SAFETY: fn contract.
        unsafe {
            self.reader
                .set_owner(Owner::new(PollTag::FdPipeReader, pipe.cast()));
        }
        if paused {
            self.reader
                .update_flags(|f| f.insert(ReaderFlags::IS_PAUSED));
        }
        let file = sys::MaybeOwnedFile::Borrowed(fd);
        match self.reader.start(bun_io::js_vm_ctx(), file, true) {
            Ok(ReadResult::Err(err)) | Err(err) => Err(err.into()),
            Ok(ReadResult::Pending | ReadResult::Done) => Ok(()),
        }
    }

    /// `None` before `start` and after EOF, a failed read or `stop`.
    fn reader(&self) -> Option<&BufferedReader> {
        (self.reader.get_fd() != Fd::INVALID).then_some(&self.reader)
    }

    /// Ends a read that this may run under, and gives back the poll. Returns `error`.
    fn stop(&self) -> i32 {
        self.reader
            .update_flags(|f| f.insert(ReaderFlags::CLOSED_WITHOUT_REPORTING));
        self.reader.release_handle();
        drop(self.reader.take_buffer());
        drop(self.write_poll_fd.take());
        self.error.get()
    }
}

bun_jsc::impl_abort_handle_owner!(FdPipe, abort_handle, |this, _cause| {
    // SAFETY: trait contract: `this` is live (armed, so `Drop` has not run).
    unsafe { &*this }.close()
});

impl FdPipe {
    /// Makes `fd` the transport of `socket` and reports it open. `Mode::Reads` reads a pipe as far as its access mode allows.
    ///
    /// `Err`: no handler ran, and `fd` is still the caller's.
    pub(crate) fn open(
        socket: RefPtr<TCPSocket>,
        fd: Fd,
        mode: Mode,
        context: &bun_jsc::ScriptExecutionContext,
    ) -> Result<JsResult<()>, sys::SystemErrno> {
        #[cfg(not(windows))]
        let reads = match mode {
            Mode::Reads => Some(ReadSide::new(fd)?),
            Mode::WriteOnly => None,
        };
        #[cfg(windows)]
        let _ = mode;
        let owner = AliasableBox::new(Self {
            handle: Default::default(),
            fd,
            socket: SocketOwnerRef::new(Some(socket.clone())),
            is_shutdown: Cell::new(false),
            rejected_send_error: Cell::new(0),
            owner: Cell::new(None),
            abort_handle: bun_jsc::AbortHandle::for_owner::<Self>(),
            #[cfg(not(windows))]
            poll: JsCell::new(None),
            #[cfg(not(windows))]
            reads,
        });
        let this = owner.as_ptr();
        // SAFETY: just allocated, and freed only by the task that `close` queues.
        let pipe = unsafe { &*this };
        #[cfg(not(windows))]
        if let Some(reads) = &pipe.reads {
            let paused = socket.flags.get().contains(Flags::PAUSE_ON_CONNECT);
            // SAFETY: `this` is on the heap. An error drops `owner`, and with it the reader.
            unsafe { reads.start(fd, this, paused) }?;
        }
        pipe.owner.set(Some(owner));
        // SAFETY: fully initialised and heap-pinned. Dropping it disarms `abort_handle` and detaches `socket`.
        unsafe {
            bun_jsc::AbortHandle::arm_owner(this, context);
            pipe.handle.set(this);
            SocketWithOwner::new(&pipe.socket, SocketTCP::from_transport(&pipe.handle)).attach();
        }
        Ok(socket.on_open())
    }

    #[cfg(not(windows))]
    fn reader(&self) -> Option<&BufferedReader> {
        self.reads.as_deref().and_then(ReadSide::reader)
    }

    /// The descriptor that `poll` asks about.
    #[cfg(not(windows))]
    fn write_poll_fd(&self) -> Option<Fd> {
        let Some(reads) = self
            .reads
            .as_deref()
            .filter(|reads| reads.reader().is_some())
        else {
            return Some(self.fd);
        };
        let duplicate = match reads.write_poll_fd.take() {
            Some(duplicate) => duplicate,
            // Above stdio, which a `File` leaves open.
            None => sys::File::from_fd(sys::dup_at_least(self.fd, 3).ok()?),
        };
        let fd = duplicate.handle();
        reads.write_poll_fd.set(Some(duplicate));
        Some(fd)
    }

    /// Returns true if `on_poll` will report that the descriptor takes bytes again.
    #[cfg(not(windows))]
    fn wait_until_writable(&self) -> bool {
        use bun_io::PollKind;
        if !WAITS_UNTIL_WRITABLE {
            return false;
        }
        let Some(fd) = self.write_poll_fd() else {
            return false;
        };
        self.poll.with_mut(|poll| {
            poll.get_or_insert_with(|| {
                let owner =
                    Owner::new(PollTag::FdPipe, core::ptr::from_ref(self).cast_mut().cast());
                // SAFETY: `owner` points to the heap allocation that holds this poll.
                unsafe { bun_io::OwnedFilePoll::new(bun_io::js_vm_ctx(), fd, owner) }
            })
            .register(PollKind::Writable, true)
            .is_ok()
        })
    }

    #[cfg(windows)]
    fn wait_until_writable(&self) -> bool {
        false
    }

    #[cfg(not(windows))]
    pub(crate) fn on_poll(&self) {
        if let Some(socket) = self.socket.cloned() {
            fold(socket.on_writable());
        }
    }

    /// The socket's data, end and read-error events. A handler can close `self`, which the queued task frees later.
    #[cfg(not(windows))]
    pub(crate) fn on_readable(&self, event: IoEvent) {
        let Some(reads) = self.reads.as_deref() else {
            return;
        };
        let result = reads
            .reader
            .read_chunks(bun_io::js_vm_ctx(), Some(event), |chunk, _| {
                let Some(socket) = self.socket.cloned() else {
                    return false;
                };
                fold(socket.on_data(&chunk));
                // `pause()` gives back the poll, and this call ends here.
                !reads.reader.has_flag(ReaderFlags::IS_PAUSED)
            });
        if let Some(socket) = self.socket.cloned() {
            match result {
                ReadResult::Pending => {}
                ReadResult::Done => {
                    reads.reader.release_handle();
                    let ends = socket.flags.get().contains(Flags::ENDS_ON_PEER_FIN);
                    fold(socket.on_end());
                    // The other end is gone, so nothing can be written either.
                    if ends {
                        self.close();
                    }
                }
                ReadResult::Err(err) => {
                    reads.error.set(i32::from(err.errno));
                    self.close();
                }
            }
        }
    }

    fn enqueue(&self) {
        if let Some(owner) = self.owner.take() {
            VirtualMachine::get()
                .event_loop()
                .enqueue_task(bun_jsc::Task::new::<Self>(owner));
        }
    }

    pub(crate) fn close_and_free(this: AliasableBox<Self>) {
        this.close();
        // A closed pipe's socket holds no handle to it.
        drop(this);
    }
}

impl Transport for FdPipe {
    fn is_closed(&self) -> bool {
        self.socket.is_none()
    }

    fn is_shutdown(&self) -> bool {
        self.is_shutdown.get()
    }

    fn write(&self, data: &[u8]) -> (i32, i32) {
        // libuv's `uv_write` on a handle that is not writable.
        #[cfg(not(windows))]
        if self
            .reads
            .as_deref()
            .is_some_and(|reads| reads.is_read_only)
        {
            let error = -super::socket_body::uv_status(sys::SystemErrno::EPIPE);
            return (0, error);
        }
        let mut written = 0;
        let mut send_error = 0;
        while written < data.len() {
            match sys::write(self.fd, &data[written..]) {
                Ok(n) => written += n,
                Err(err) if err.is_retry() && self.wait_until_writable() => break,
                Err(err) => {
                    send_error =
                        -super::socket_body::uv_status(sys::SystemErrno::from_raw(err.errno));
                    break;
                }
            }
        }
        (i32::try_from(written).expect("int cast"), send_error)
    }

    fn raw_write(&self, data: &[u8]) -> i32 {
        self.write(data).0
    }

    fn shutdown(&self) {
        self.is_shutdown.set(true);
    }

    fn close(&self) {
        let Some(socket) = self.socket.take() else {
            return;
        };
        #[cfg(not(windows))]
        self.poll.set(None);
        #[cfg(not(windows))]
        let read_error = self.reads.as_deref().map_or(0, ReadSide::stop);
        #[cfg(windows)]
        let read_error = 0;
        // Leaves stdin, stdout and stderr open. The program may have closed the descriptor itself.
        let _ = self.fd.close_allowing_bad_file_descriptor(None);
        self.enqueue();
        let handle = SocketTCP::from_transport(&self.handle);
        let code = match self.rejected_send_error.get() {
            0 => read_error,
            send_error => send_error,
        };
        fold(socket.on_close(handle, code));
    }

    fn pause_stream(&self) -> bool {
        #[cfg(not(windows))]
        if let Some(reader) = self.reader() {
            reader.pause();
        }
        true
    }

    fn resume_stream(&self) -> bool {
        #[cfg(not(windows))]
        if let Some(reader) = self.reader() {
            let _ = reader.unpause();
            // What is in the pipe arrives from the event loop, like after a uSockets resume. So does the close for a descriptor that cannot be waited on.
            if let ReadResult::Err(err) = reader.watch(bun_io::js_vm_ctx())
                && let Some(reads) = &self.reads
            {
                reads.error.set(i32::from(err.errno));
                self.enqueue();
            }
        }
        true
    }

    fn fd(&self) -> Fd {
        self.fd
    }

    fn reject_send(&self, error: i32) {
        self.rejected_send_error.set(error);
        self.is_shutdown.set(true);
        self.enqueue();
    }

    fn rejected_send_error(&self) -> i32 {
        self.rejected_send_error.get()
    }
}

impl bun_event_loop::Taskable for FdPipe {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FdPipe;
    type Payload = AliasableBox<Self>;
    /// What the task does runs no script by then.
    fn release_unrun(this: Self::Payload) {
        Self::close_and_free(this);
    }
    /// A socket's own hop. Its handlers carry their context.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}
