//! Streams an already-open file descriptor to a uWS `AnyResponse`, handling
//! backpressure, client aborts, and fd lifetime. Shared by `FileRoute` (static
//! file routes) and `RequestContext` (file-blob bodies returned from `fetch`
//! handlers) so both get the same abort-safe lifecycle and so the SSL/Windows
//! path streams instead of buffering the whole file.
//!
//! The caller writes status + headers first, then hands off body streaming by
//! calling `start()`. Exactly one of complete / abort / error fires, exactly
//! once; after it fires the caller must not touch `resp` body methods again.

use core::cell::Cell;

use bun_io::Closer;
use bun_io::pipe_reader::ReaderFlags;
use bun_io::{BufferedReader, FileType, IoEvent, Owner, PollTag, ReadResult, ReadState};
use bun_ptr::{CellExt as _, OptionCellExt as _, RefPtr};
use bun_removable_features::removable_body_behind_value;
#[cfg(any(target_os = "linux", target_os = "android"))]
use bun_sys as sys;
use bun_sys::{Fd, File, MaybeOwnedFile};
use bun_uws::{AnyResponse, StoredResponse, WriteResult};

use crate::server::jsc::VirtualMachine;
use crate::server::{AnyRequestContext, DirectoryRoute, FileRoute, PendingRequest};

bun_output::declare_scope!(FileResponseStream, hidden);

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct FileResponseStream {
    ref_count: Cell<u32>,
    /// Not used after the call that sets `RESPONSE_DONE` has returned. `on_aborted` is one such call.
    resp: StoredResponse,
    event_loop: bun_io::EventLoopCtx,
    reader: BufferedReader,
    /// After `reader`, whose poll goes first.
    fd: StreamFd,

    /// Taken by whichever of complete / abort / error fires first.
    owner: Cell<Option<StreamOwner>>,

    mode: Cell<Mode>,
    sendfile: Cell<Sendfile>,

    state: Cell<State>,
    /// Bytes in front of a slice of a pipe, which cannot seek.
    bytes_to_skip: Cell<usize>,
    /// For the uWS callbacks and the reader, until `finish()`.
    self_ref: Cell<Option<RefPtr<Self>>>,
}

#[derive(Copy, Clone, Eq, PartialEq, strum::IntoStaticStr)]
#[repr(u8)]
pub enum Mode {
    Reader,
    Sendfile,
}

#[derive(Copy, Clone)]
struct Sendfile {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    socket_fd: Fd,
    remain: u64,
    offset: u64,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    has_set_on_writable: bool,
}

#[allow(
    clippy::derivable_impls,
    reason = "only derivable where the linux/android-gated fields are absent; `Fd` has no \
              `Default` impl, so `#[derive(Default)]` would not compile on linux/android"
)]
impl Default for Sendfile {
    fn default() -> Self {
        Self {
            #[cfg(any(target_os = "linux", target_os = "android"))]
            socket_fd: Fd::INVALID,
            remain: 0,
            offset: 0,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            has_set_on_writable: false,
        }
    }
}

bitflags::bitflags! {
    #[derive(Default, Copy, Clone)]
    #[repr(transparent)]
    struct State: u8 {
        const RESPONSE_DONE = 1 << 0;
        const RESP_DETACHED = 1 << 2;
    }
}

/// The descriptor that a response is read from.
pub(crate) struct StreamFd(MaybeOwnedFile);

impl StreamFd {
    pub(crate) fn borrowed(fd: Fd) -> Self {
        Self(MaybeOwnedFile::Borrowed(fd))
    }

    pub(crate) fn get(&self) -> Fd {
        self.0.fd()
    }
}

impl From<File> for StreamFd {
    fn from(file: File) -> Self {
        Self(file.into())
    }
}

impl Drop for StreamFd {
    fn drop(&mut self) {
        if let MaybeOwnedFile::Owned(file) = core::mem::take(&mut self.0) {
            Closer::close(file);
        }
    }
}

pub(crate) struct StartOptions {
    pub fd: StreamFd,
    pub resp: StoredResponse,
    pub vm: bun_ptr::BackRef<VirtualMachine>,
    pub file_type: FileType,
    /// Byte offset into the file to begin reading from.
    pub offset: u64,
    /// Maximum bytes to send; `None` reads to EOF. For regular files this
    /// should be `stat.size - offset` (after Range/slice clamping).
    pub length: Option<u64>,
    /// Of a pipe, which has no `length`: how much is sent from `offset` on. `None` reads to EOF.
    pub length_of_pipe: Option<u64>,
    pub owner: StreamOwner,
}

/// Who hears about the end of the stream. Exactly one of complete / abort /
/// error is delivered, exactly once.
pub(crate) enum StreamOwner {
    /// A reload can remove the route from the route table meanwhile.
    FileRoute(PendingRequest<RefPtr<FileRoute>>),
    DirectoryRoute(PendingRequest<RefPtr<DirectoryRoute>>),
    RequestContext(AnyRequestContext),
}

#[derive(Clone, Copy)]
enum StreamEnd<'a> {
    Complete,
    Abort(AnyResponse<'a>),
    /// `force_close()` already ran.
    Error,
}

impl StreamOwner {
    fn deliver(self, end: StreamEnd) {
        match self {
            StreamOwner::FileRoute(route) => drop(route),
            StreamOwner::DirectoryRoute(route) => drop(route),
            StreamOwner::RequestContext(ctx) => removable_body_behind_value!(Serve, {
                match end {
                    StreamEnd::Complete | StreamEnd::Error => ctx.on_file_stream_complete(),
                    StreamEnd::Abort(resp) => ctx.on_abort(resp),
                }
            }),
        }
    }
}

impl FileResponseStream {
    pub(crate) fn start(opts: StartOptions) {
        let sendfile_length = opts
            .length
            .filter(|&length| can_sendfile(opts.resp.get(), opts.file_type, length));

        let owned = RefPtr::new(FileResponseStream {
            ref_count: Cell::new(1),
            resp: opts.resp,
            event_loop: opts.vm.loop_ctx(),
            fd: opts.fd,
            owner: Cell::new(Some(opts.owner)),
            mode: Cell::new(if sendfile_length.is_some() {
                Mode::Sendfile
            } else {
                Mode::Reader
            }),
            reader: BufferedReader::init(),
            sendfile: Cell::new(Sendfile::default()),
            state: Cell::new(State::default()),
            bytes_to_skip: Cell::new(0),
            self_ref: Cell::new(None),
        });
        owned.self_ref.set(Some(owned.clone()));
        let this = owned.as_ptr();
        let this_ref: &Self = &owned;

        let resp = this_ref.resp.get();
        // Arm without storing a value: `server.timeout()` may have set one, and sendfile(2) makes no uWS write that would arm it.
        resp.reset_timeout();
        if opts.length.is_some() {
            resp.mark_fixed_length_file_body();
        }
        resp.on_aborted(
            |p: *mut FileResponseStream, r| {
                // SAFETY: uWS hands back the userdata pointer set below; the
                // guard keeps `*p` alive across the handler.
                unsafe {
                    let _guard = RefPtr::init_ref(p);
                    (*p).on_aborted(r);
                }
            },
            this,
        );

        bun_output::scoped_log!(
            FileResponseStream,
            "start mode={} len={:?}",
            <&'static str>::from(this_ref.mode.get()),
            opts.length
        );

        if let Some(remain) = sendfile_length {
            this_ref.sendfile.set(Sendfile {
                #[cfg(any(target_os = "linux", target_os = "android"))]
                socket_fd: resp.get_native_handle(),
                offset: opts.offset,
                remain,
                #[cfg(any(target_os = "linux", target_os = "android"))]
                has_set_on_writable: false,
            });
            resp.prepare_for_sendfile();
            let _ = this_ref.on_sendfile();
            return;
        }

        if opts.file_type != FileType::File {
            this_ref.bytes_to_skip.set(opts.offset as usize);
            let limit = (opts.length_of_pipe).map(|length| length.saturating_add(opts.offset));
            this_ref.start_reader(opts.file_type, None, limit);
            return;
        }

        // The caller's fd can be at any position, so read its file at `offset` even when that's 0.
        let positional = opts.offset > 0 || !this_ref.fd.0.is_owned();
        this_ref.start_reader(
            opts.file_type,
            positional.then_some(opts.offset),
            opts.length,
        );
    }

    /// Reads with `pread` from `offset`, or with `read` from the fd's position if `None`.
    fn start_reader(&self, file_type: FileType, offset: Option<u64>, length: Option<u64>) {
        let Some(this) = self.root_ptr() else {
            return;
        };
        let reader = &self.reader;
        let pollable = file_type != FileType::File;
        reader.update_flags(|f| {
            f.set(ReaderFlags::POLLABLE | ReaderFlags::NONBLOCKING, pollable);
            f.set(ReaderFlags::SOCKET, file_type == FileType::Socket);
        });
        // The reader reports the end of the body as EOF, so `on_read_chunk` ends the response there like at a real EOF.
        reader.set_limit(length.map(|len| len as usize));
        let owner = Owner::new(PollTag::FileResponseStream, this.cast());
        // SAFETY: `owner` points to the heap allocation that holds this reader.
        unsafe { reader.set_owner(owner) };

        let event_loop = self.event_loop;
        let fd = MaybeOwnedFile::Borrowed(self.fd.get());
        let start_result = match offset {
            Some(offset) => reader.start_file_offset(event_loop, fd, pollable, offset as usize),
            None => reader.start(event_loop, fd, pollable),
        };
        match start_result {
            Ok(result) => self.on_read_result(&result),
            Err(_) => return self.fail(),
        }

        reader.update_ref(true);

        self.read(None);
    }

    /// Has the allocation's provenance, unlike `self`: a callback may free through it. `None` after `finish()`.
    fn root_ptr(&self) -> Option<*mut Self> {
        self.self_ref.read(|this| this.as_ref().map(RefPtr::as_ptr))
    }

    fn arm_on_writable(&self) {
        let Some(this) = self.root_ptr() else {
            return;
        };
        self.resp.get().on_writable(
            |p: *mut FileResponseStream, off, r| {
                // SAFETY: uWS hands back the userdata pointer set below; the
                // guard keeps `*p` alive across the handler.
                unsafe {
                    let _guard = RefPtr::init_ref(p);
                    (*p).on_writable(off, r)
                }
            },
            this,
        );
    }

    #[inline]
    fn insert_state(&self, flags: State) {
        self.state.set(self.state.get() | flags);
    }

    fn deliver(&self, end: StreamEnd) {
        if let Some(owner) = self.owner.take() {
            owner.deliver(end);
        }
    }

    // ───────────────────────── reader backend ─────────────────────────

    pub(crate) fn read(&self, event: Option<IoEvent>) {
        let result = self
            .reader
            .read_chunks(self.event_loop, event, |chunk, state| {
                self.on_read_chunk(&chunk, state)
            });
        self.on_read_result(&result);
    }

    fn on_read_chunk(&self, chunk: &[u8], state: ReadState) -> bool {
        if self.state.get().contains(State::RESPONSE_DONE) {
            return false;
        }

        let skipped = self.bytes_to_skip.get().min(chunk.len());
        self.bytes_to_skip.update(|count| count - skipped);
        let chunk = &chunk[skipped..];
        if chunk.is_empty() && skipped > 0 && state != ReadState::Eof {
            return true;
        }

        let resp = self.resp.get();

        if state == ReadState::Eof {
            self.insert_state(State::RESPONSE_DONE);
            self.detach_resp();
            resp.end(chunk, self.should_close_connection());
            self.deliver(StreamEnd::Complete);
            return false;
        }

        match resp.write(chunk) {
            WriteResult::Backpressure(_) => {
                self.arm_on_writable();
                self.reader.pause();
                false
            }
            WriteResult::WantMore(_) => true,
        }
    }

    fn on_read_result(&self, result: &ReadResult) {
        match result {
            ReadResult::Pending => {}
            ReadResult::Done => self.finish(),
            ReadResult::Err(_) => self.fail(),
        }
    }

    fn on_writable(&self, _: u64, _: AnyResponse) -> bool {
        bun_output::scoped_log!(FileResponseStream, "onWritable");

        if self.mode.get() == Mode::Sendfile {
            return self.on_sendfile();
        }

        if self.reader.is_done() {
            self.finish();
            return true;
        }
        // A paused POSIX reader ignores `read()`.
        self.on_read_result(&self.reader.unpause());
        self.read(None);
        true
    }

    // ───────────────────────── sendfile backend ─────────────────────────

    fn on_sendfile(&self) -> bool {
        bun_output::scoped_log!(
            FileResponseStream,
            "onSendfile remain={} offset={}",
            self.sendfile.get().remain,
            self.sendfile.get().offset
        );
        if self.state.get().contains(State::RESPONSE_DONE) {
            self.finish();
            return false;
        }

        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            // sendfile() bypasses the userspace socket buffer, so an unsent
            // header tail parked there must flush first or file bytes overtake
            // it on the wire. The writable path re-enters here once it has.
            let buffered = self.resp.get().get_buffered_amount();
            if buffered > 0 {
                bun_output::scoped_log!(
                    FileResponseStream,
                    "deferring sendfile behind {} buffered bytes",
                    buffered
                );
                return self.arm_sendfile_writable();
            }
        }

        #[cfg(any(target_os = "linux", target_os = "android"))]
        loop {
            let mut sf = self.sendfile.get();
            let adjusted = sf.remain.min(i32::MAX as u64);
            let start: i64 = i64::try_from(sf.offset).expect("int cast");
            let mut off = start;
            let rc = sys::linux::sendfile(
                sf.socket_fd.native(),
                self.fd.get().native(),
                Some(&mut off),
                adjusted as usize,
            );
            let errno = sys::get_errno(rc);
            let sent: u64 = (off - start).max(0).unsigned_abs();
            sf.offset = u64::try_from(off).expect("int cast");
            sf.remain = sf.remain.saturating_sub(sent);
            self.sendfile.set(sf);

            match errno {
                sys::E::SUCCESS => {
                    if sf.remain == 0 || sent == 0 {
                        self.end_sendfile();
                        return false;
                    }
                    return self.arm_sendfile_writable();
                }
                sys::E::EINTR => continue,
                sys::E::EAGAIN => return self.arm_sendfile_writable(),
                // The kernel, a seccomp filter or the file's filesystem doesn't allow sendfile(2).
                sys::E::EINVAL | sys::E::ENOSYS | sys::E::ENOTSUP | sys::E::EPERM => {
                    self.mode.set(Mode::Reader);
                    self.start_reader(FileType::File, Some(sf.offset), Some(sf.remain));
                    return true;
                }
                // The client left. Closing the socket runs `on_aborted`.
                sys::E::EPIPE | sys::E::ECONNRESET | sys::E::ETIMEDOUT => {
                    self.resp.get().force_close();
                    self.fail();
                    return false;
                }
                _ => {
                    self.fail();
                    return false;
                }
            }
        }
        #[cfg(not(any(target_os = "linux", target_os = "android")))]
        {
            unreachable!() // can_sendfile gates this
        }
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn arm_sendfile_writable(&self) -> bool {
        bun_output::scoped_log!(FileResponseStream, "armSendfileWritable");
        if !self.sendfile.get().has_set_on_writable {
            self.sendfile.update(|sf| Sendfile {
                has_set_on_writable: true,
                ..sf
            });
            self.arm_on_writable();
        }
        self.resp.get().request_writable();
        true
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn end_sendfile(&self) {
        bun_output::scoped_log!(FileResponseStream, "endSendfile");
        if self.state.get().contains(State::RESPONSE_DONE) {
            return;
        }
        self.insert_state(State::RESPONSE_DONE);
        self.detach_resp();
        let resp = self.resp.get();
        resp.end_send_file(self.sendfile.get().offset, self.should_close_connection());
        self.deliver(StreamEnd::Complete);
        // `end_send_file` bypasses every shouldCloseConnection() gate: it does
        // not go through internalEnd, and the onWritable gate is skipped
        // because this frame returns `false` to it. Run the gate here — after
        // `deliver`, because the owner must see a live socket — so Connection: close
        // and the graceful-stop close-when-idle mark actually close.
        //
        // `resp` is still valid here: usockets never frees a socket
        // synchronously — us_socket_close only links it onto the loop's
        // closed list, freed by us_internal_free_closed_sockets at the end of
        // the loop iteration — so the allocation outlives this frame no
        // matter what `deliver` did. It is still
        // *this* HTTP socket: an upgrade (us_socket_adopt) is only reachable
        // from a live in-flight request, and this one just completed. And if
        // anything in the frame closed it, the shim's leading
        // us_socket_is_closed check returns before touching the
        // ext. Only `finish()` runs after this, and it never touches `resp`.
        resp.close_if_done_and_marked();
        self.finish();
    }

    // ───────────────────────── lifecycle ─────────────────────────

    fn on_aborted(&self, _: AnyResponse) {
        bun_output::scoped_log!(FileResponseStream, "onAborted");
        if !self.state.get().contains(State::RESPONSE_DONE) {
            self.insert_state(State::RESPONSE_DONE);
            self.detach_resp();
            // An `abort` listener may close the fd, and epoll cannot remove a closed fd.
            self.reader.release_handle();
            self.deliver(StreamEnd::Abort(self.resp.get()));
        }
        self.finish();
    }

    /// A file that ran out before `StartOptions::length` leaves the client waiting for the rest of its Content-Length, so close.
    fn should_close_connection(&self) -> bool {
        let ended_short = match self.mode.get() {
            Mode::Reader => self.reader.is_below_limit(),
            Mode::Sendfile => self.sendfile.get().remain > 0,
        };
        ended_short || self.resp.get().should_close_connection()
    }

    fn fail(&self) {
        if !self.state.get().contains(State::RESPONSE_DONE) {
            self.insert_state(State::RESPONSE_DONE);
            self.detach_resp();
            self.resp.get().force_close();
            self.deliver(StreamEnd::Error);
        }
        self.finish();
    }

    /// Clears the uWS callbacks pointing at us; runs before `resp.end()` / `end_send_file()` / `force_close()` hand the socket back to uWS, after which nothing here touches `resp`.
    fn detach_resp(&self) {
        if self.state.get().contains(State::RESP_DETACHED) {
            return;
        }
        self.insert_state(State::RESP_DETACHED);
        let resp = self.resp.get();
        resp.clear_on_writable();
        resp.clear_aborted();
        resp.clear_timeout();
    }

    fn finish(&self) {
        bun_output::scoped_log!(
            FileResponseStream,
            "finish (already={})",
            self.self_ref.is_none()
        );
        // Never the last ref: every entry point that can reach here holds its own.
        let Some(_self_ref) = self.self_ref.take() else {
            return;
        };

        if !self.state.get().contains(State::RESPONSE_DONE) {
            self.insert_state(State::RESPONSE_DONE);
            self.detach_resp();
            let resp = self.resp.get();
            // `end` writes a chunked body's final chunk, or `Content-Length: 0` if no
            // length was declared, and runs the uWS close check.
            resp.end(b"", self.should_close_connection());
            self.deliver(StreamEnd::Complete);
        }
    }
}

fn can_sendfile(resp: AnyResponse, file_type: FileType, length: u64) -> bool {
    // Matches the cfg on `on_sendfile`. macOS is excluded: XNU's sendfile can
    // sleep uninterruptibly under mbuf pressure, leaving the process unkillable;
    // the BufferedReader path stays non-blocking.
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        let _ = (resp, file_type, length);
        return false;
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        // sendfile() needs a real socket fd; SSL writes go through BIO and H3
        // through lsquic stream frames — neither has one.
        if !matches!(resp, AnyResponse::TCP(_)) {
            return false;
        }
        if file_type != FileType::File {
            return false;
        }
        // Below ~1MB the syscall + dual-readiness overhead doesn't pay off.
        length >= (1 << 20)
    }
}
