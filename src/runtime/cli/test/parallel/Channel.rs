//! Bidirectional IPC channel for `bun test --parallel`. Reads are
//! frame-decoded by the owner between ticks; writes go through the platform
//! socket/pipe with backpressure buffered and drained via the loop, so a full
//! kernel buffer never truncates a frame.
//!
//! POSIX backend: `uws::NewSocketHandler` adopted from a socketpair fd.
//! Windows backend: a reader and a writer over the inherited duplex pipe end.
//!
//! Lifetime: a `Channel` is embedded as a field in an owner that outlives all
//! callbacks (the coordinator's `Worker[]`, or the worker's
//! `CoordinatorLink` which lives for the process).

use core::cell::Cell;

use bun_collections::VecExt;
use bun_jsc::JsCell;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_sys::File;
#[cfg(not(windows))]
use bun_uws as uws;
use bun_uws_sys::thunk::ExtSlot;
#[cfg(not(windows))]
use bun_uws_sys::vtable::SocketWithExt;

#[cfg(windows)]
use bun_io::{
    BufferedReader, IoEvent, Owner, Pipe, PollTag, ReadResult, StreamingWriter, WriteHandler,
    WriteStatus,
};

use super::frame;

#[derive(Default)]
pub(crate) struct Channel {
    /// Incoming bytes that the owner has not read as frames yet.
    r#in: JsCell<Vec<u8>>,
    /// `in` has grown since the owner last took it.
    has_incoming: Cell<bool>,
    /// Outgoing bytes the kernel didn't accept yet.
    #[cfg(not(windows))]
    out: JsCell<Vec<u8>>,
    pub(crate) done: Cell<bool>,
    /// What made this end give the channel up, where that has a report of its own. Set together with `done`.
    /// The coordinator kills such a worker and reports this rather than the exit status it caused.
    pub(crate) failure: Cell<Option<Failure>>,
    /// A corrupt frame or a failed write that the coordinator has not killed the worker for yet.
    pub(crate) kill_pending: Cell<bool>,

    pub(crate) backend: Backend,
}

#[derive(Clone, Copy)]
pub(crate) enum Failure {
    /// The peer's byte stream stopped decoding as frames, i.e. something in
    /// the peer wrote straight to fd 3: a length `next_frame` rejected.
    CorruptFrame,
    /// A write failed while the peer still held its end, so no retry can send the frame.
    #[cfg_attr(windows, expect(dead_code))]
    Write(bun_sys::E),
}

impl Failure {
    fn write_error(errno: bun_sys::E) -> bun_sys::Error {
        bun_sys::Error::from_code(errno, bun_sys::Tag::send)
    }
}

impl core::fmt::Display for Failure {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match *self {
            Failure::CorruptFrame => f.write_str("corrupt IPC frame, something wrote to fd 3"),
            Failure::Write(errno) => {
                let error = Self::write_error(errno);
                let name = bstr::BStr::new(error.name());
                write!(f, "could not write to its IPC channel: {name}")
            }
        }
    }
}

/// `in`, taken out while its frames are decoded.
pub(crate) struct IncomingFrames {
    bytes: Vec<u8>,
    head: usize,
    is_corrupt: bool,
}

impl IncomingFrames {
    pub(crate) fn next_frame(&mut self) -> Option<(frame::Kind, frame::Reader<'_>)> {
        let (&[ref len @ .., kind], rest) =
            self.bytes[self.head..].split_first_chunk::<{ frame::HEADER_LEN }>()?;
        let len = u32::from_le_bytes(*len);
        // `Ready` carries no payload.
        let Some(kind) = (frame::Kind::try_from(kind).ok())
            .filter(|&kind| len <= frame::MAX_PAYLOAD && (kind != frame::Kind::Ready || len == 0))
        else {
            self.is_corrupt = true;
            return None;
        };
        let p = rest.get(..len as usize)?;
        self.head += frame::HEADER_LEN + p.len();
        Some((kind, frame::Reader { p }))
    }
}

#[cfg(windows)]
pub(crate) type Backend = WindowsBackend;
#[cfg(not(windows))]
pub(crate) type Backend = PosixBackend;

// -- POSIX (usockets) --------------------------------------------------------

#[cfg(not(windows))]
#[derive(Default)]
pub(crate) struct PosixBackend {
    pub(crate) socket: uws::SocketCell<false>,
    /// Bytes at the front of `out` already written to the kernel;
    /// front-draining per partial write instead is quadratic in backlog size.
    out_head: Cell<usize>,
}

#[cfg(not(windows))]
impl Channel {
    /// Shared embedded group for this channel. Uses `.dynamic` kind +
    /// its own vtable because the channel is an internal-only one-off — not worth a
    /// `SocketKind` value of its own. The per-file isolation swap skips
    /// `rare.test_parallel_ipc_group` so the coordinator link survives.
    fn ensure_posix_group(vm: &VirtualMachine) -> uws::InitializedGroup<'_> {
        let vt = uws::vtable::make::<Self>();
        vm.rare_data().test_parallel_ipc_group(vm.uws_loop(), vt)
    }
}

// -- Windows -----------------------------------------------------------------

#[cfg(windows)]
pub(crate) struct WindowsBackend {
    reader: BufferedReader,
    writer: StreamingWriter,
}

#[cfg(windows)]
impl Default for WindowsBackend {
    fn default() -> Self {
        Self {
            reader: BufferedReader::init(),
            writer: StreamingWriter::default(),
        }
    }
}

// -- adopt -------------------------------------------------------------------

impl Channel {
    /// Adopt a duplex fd into the channel and start reading. POSIX: the
    /// socketpair end. Windows: the inherited named-pipe end (worker side).
    pub(crate) fn adopt(this: ExtSlot<Self>, vm: &VirtualMachine, end: File) -> bool {
        let fd = end.fd();
        #[cfg(windows)]
        {
            let Ok(pipe) = Pipe::open_duplex(vm.uws_loop().port(), fd) else {
                return false;
            };
            pipe.enable_read_ahead();
            // As on POSIX: the link is no work of the tests, and the worker holds the loop itself while it waits for a command.
            pipe.update_ref(false);
            vm.rare_data().has_test_coordinator_pipe.set(true);
            // `pipe` closes it.
            end.into_raw();
            return this.owner_ref().adopt_pipe(pipe);
        }
        #[cfg(not(windows))]
        {
            let g = Self::ensure_posix_group(vm);
            let (kind, fd) = (uws::SocketKind::Dynamic, fd.native());
            let target = uws::ConnectTarget::Fd { fd, ipc: true };
            let cell = &raw const this.owner_ref().backend.socket;
            // SAFETY: only channels use the group. `this` keeps the channel in place, and `on_close` detaches the socket.
            let sock = unsafe {
                let Ok(sock) = g.connect_with_ext(kind, None, target, 0, this) else {
                    return false;
                };
                (*cell).set(uws::SocketCell::new(sock));
                sock
            };
            // `sock` closes it.
            end.into_raw();
            sock.set_timeout(0);
            true
        }
    }

    /// `adopt` for the coordinator's end, which it shares with no other process.
    pub(crate) fn adopt_exclusive(this: ExtSlot<Self>, vm: &VirtualMachine, end: File) -> bool {
        #[cfg(windows)]
        return (this.owner_ref()).adopt_pipe(Pipe::new_exclusive(vm.uws_loop().port(), end));
        #[cfg(not(windows))]
        Self::adopt(this, vm, end)
    }

    #[cfg(windows)]
    fn adopt_pipe(&self, pipe: Pipe) -> bool {
        let this = core::ptr::from_ref(self).cast_mut();
        let owner = Owner::new(PollTag::TestParallelChannel, this.cast());
        // SAFETY: `owner` points to `self`, which holds the reader and the writer and does not move after adoption.
        unsafe {
            self.backend.reader.set_owner(owner);
            self.backend.writer.set_owner(owner);
        }
        self.backend.writer.set_pipe(pipe.clone());
        self.backend.reader.start_with_pipe(pipe).is_ok()
    }

    // -- write ---------------------------------------------------------------

    /// Queue and write a complete encoded frame. If the kernel accepts only
    /// part of it (or there's already a backlog), the remainder is buffered
    /// and the writable callback finishes it.
    pub(crate) fn send(&self, frame_bytes: &[u8]) {
        if self.done.get() {
            return;
        }
        #[cfg(windows)]
        {
            let writer = &self.backend.writer;
            if writer.has_pending_data() {
                writer.enqueue(frame_bytes);
            } else {
                writer.try_write(self, &[frame_bytes]);
            }
        }
        #[cfg(not(windows))]
        {
            if !self.out.get().is_empty() {
                self.out.with_mut(|out| out.extend_from_slice(frame_bytes));
                return;
            }
            let Some(w) = self.write_some(frame_bytes) else {
                return;
            };
            if w < frame_bytes.len() {
                self.out
                    .with_mut(|out| out.extend_from_slice(&frame_bytes[w..]));
            }
        }
    }

    /// How much of `bytes` the kernel took. `None` if the write failed: the bytes are not sent later.
    #[cfg(not(windows))]
    fn write_some(&self, bytes: &[u8]) -> Option<usize> {
        let socket = self.backend.socket.get();
        let (wrote, errno) = socket.write_check_error_no_retry(bytes);
        if errno != 0 {
            let errno = u16::try_from(errno).map_or(bun_sys::E::EUNKNOWN, bun_sys::E::from_raw);
            self.on_write_error(errno);
            return None;
        }
        Some(usize::try_from(wrote).unwrap_or(0))
    }

    /// True while any encoded bytes are still queued or in flight.
    pub(crate) fn has_pending_writes(&self) -> bool {
        #[cfg(windows)]
        {
            self.backend.writer.has_pending_data()
        }
        #[cfg(not(windows))]
        {
            !self.out.get().is_empty()
        }
    }

    /// For before a wait. A descriptor that a test closed gives no writable event, so only a write finds that out.
    pub(crate) fn retry_writes(&self) {
        #[cfg(not(windows))]
        self.flush();
    }

    /// Best-effort drain of any buffered writes.
    #[cfg(not(windows))]
    fn flush(&self) {
        while !self.done.get() {
            let mut pending = self.out.replace(Vec::new());
            let mut head = self.backend.out_head.get();
            debug_assert!(head <= pending.len());
            if pending.len() <= head {
                self.backend.out_head.set(0);
                self.out.set(pending);
                return;
            }
            let Some(w) = self.write_some(&pending[head..]) else {
                self.backend.out_head.set(0);
                return;
            };
            let w = w.min(pending.len() - head);
            head += w;
            if head == pending.len() {
                pending.clear();
                head = 0;
            } else if head >= pending.len() - head {
                // Sent prefix caught up to the tail: compact (amortized linear).
                pending.drain_front(head);
                head = 0;
            }
            self.backend.out_head.set(head);
            self.out.with_mut(|cur| {
                pending.extend_from_slice(cur);
                *cur = pending;
            });
            if w == 0 {
                return;
            }
        }
    }

    // -- read ----------------------------------------------------------------

    fn ingest(&self, data: &[u8]) {
        if self.done.get() {
            return;
        }
        self.r#in.with_mut(|r#in| r#in.extend_from_slice(data));
        self.has_incoming.set(true);
    }

    /// `None` if nothing has arrived since the last call. Goes back through `restore_incoming`.
    pub(crate) fn take_incoming(&self) -> Option<IncomingFrames> {
        self.has_incoming.take().then(|| IncomingFrames {
            bytes: self.r#in.take(),
            head: 0,
            is_corrupt: false,
        })
    }

    pub(crate) fn restore_incoming(&self, mut incoming: IncomingFrames) {
        if incoming.is_corrupt {
            return self.mark_corrupt();
        }
        incoming.bytes.drain_front(incoming.head);
        debug_assert!(self.r#in.get().is_empty());
        self.r#in.set(incoming.bytes);
    }

    fn mark_failed(&self) {
        self.done.set(true);
        self.kill_pending.set(true);
    }

    fn mark_corrupt(&self) {
        self.failure.set(Some(Failure::CorruptFrame));
        self.mark_failed();
    }

    #[cfg(not(windows))]
    fn on_write_error(&self, errno: bun_sys::E) {
        use bun_sys::E;
        let is_peer_gone = match errno {
            E::EPIPE | E::ECONNRESET | E::ECONNABORTED | E::ENOTCONN => true,
            // What macOS can return while the peer closes. libuv reads it as ECONNRESET.
            #[cfg(target_os = "macos")]
            E::EPROTOTYPE => true,
            _ => false,
        };
        // A peer that closed its end or exited is the end of the channel and no failure of this end.
        // The close event reports it, once everything that the peer sent has been read.
        if !is_peer_gone {
            self.failure.set(Some(Failure::Write(errno)));
            self.mark_failed();
        }
    }

    /// The failed write that made this end give the channel up.
    pub(crate) fn write_error(&self) -> Option<bun_sys::Error> {
        match self.failure.get() {
            Some(Failure::Write(errno)) => Some(Failure::write_error(errno)),
            Some(Failure::CorruptFrame) | None => None,
        }
    }
}

impl Drop for Channel {
    fn drop(&mut self) {
        self.done.set(true);
        #[cfg(not(windows))]
        {
            let sock = self.backend.socket.get();
            self.backend.socket.detach();
            if !sock.is_detached() {
                sock.close(uws::CloseCode::Normal);
            }
        }
        // `in` / `out` Vec drop automatically.
    }
}

// -- platform callbacks ------------------------------------------------------

#[cfg(not(windows))]
impl uws::vtable::Handler for Channel {
    type Ext = ExtSlot<Self>;

    const HAS_ON_DATA: bool = true;
    const HAS_ON_WRITABLE: bool = true;
    const HAS_ON_CLOSE: bool = true;

    fn on_data(s: &SocketWithExt<Self::Ext>, data: &[u8]) {
        s.ext().owner_ref().ingest(data);
    }

    fn on_writable(s: &SocketWithExt<Self::Ext>) {
        s.ext().owner_ref().flush();
    }

    fn on_close(s: &SocketWithExt<Self::Ext>, _: i32) {
        let this = s.ext().owner_ref();
        this.backend.socket.detach();
        this.done.set(true);
    }
}

#[cfg(windows)]
impl Channel {
    pub(crate) fn on_io(&self, event: IoEvent) {
        if let IoEvent::Write(_) = event {
            return self.backend.writer.on_io(self, event);
        }
        let reader = &self.backend.reader;
        let result = reader.read_chunks(bun_io::js_vm_ctx(), Some(event), |chunk, _| {
            self.ingest(&chunk);
            true
        });
        if !matches!(result, ReadResult::Pending) {
            self.done.set(true);
            reader.deinit();
            self.backend.writer.close(self);
        }
    }
}

#[cfg(windows)]
impl WriteHandler for Channel {
    fn on_write(&self, _: usize, _: WriteStatus) {}

    fn on_error(&self, _: bun_sys::Error) {
        if !self.done.get() {
            self.mark_failed();
        }
    }

    fn on_close(&self) {}
}
