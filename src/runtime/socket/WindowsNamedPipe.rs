//! Wrapper that provides a socket-like API for Windows Named Pipes.
//!
//! This allows us to use the same networking interface and event handling
//! patterns across platforms, treating Named Pipes as if they were regular
//! sockets. The wrapper translates between µWebSockets' socket-based API
//! and Windows Named Pipe operations, enabling seamless cross-platform
//! IPC without requiring separate code paths for Windows vs Unix domain sockets.
//!
//! Integration with µWebSockets/uSockets:
//! - Uses the same event loop and timer mechanisms as other socket types
//! - Implements compatible handlers (onOpen, onData, onClose, etc.) that match uSockets callbacks
//! - Supports SSL/TLS wrapping through the same BoringSSL integration used by TCP sockets
//! - Provides streaming writer interface that mirrors uSockets' write operations
//! - Maintains the same connection lifecycle and state management as network sockets
//! - Enables transparent use of Named Pipes in contexts expecting standard socket APIs

use core::cell::{Cell, OnceCell};
use core::ffi::c_uint;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_boringssl_sys as boringssl;
use bun_core::timespec;
use bun_io::{
    BufferedReader, IoEvent, Owner, Pipe, PipeConnect, PollTag, ReadResult, StreamingWriter,
    WriteHandler, WriteStatus,
};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{GlobalRef, SysErrorJsc};
use bun_ptr::{AliasableBox, OptionCellExt as _, RefPtr};
use bun_sys::{self, Fd, SystemErrno};
use bun_uws::ssl_wrapper::{self, SSLWrapper};
use bun_uws::{
    self as uws, CloseCode, SocketOwner as _, SocketOwnerRef, SocketWithOwner, TlsRole, Transport,
    us_bun_verify_error_t,
};

use crate::dispatch::fold;
use crate::socket::{NewSocket, TCPSocket, TLSSocket};
use crate::timer::{EventLoopTimer, EventLoopTimerTag};

bun_output::declare_scope!(WindowsNamedPipe, visible);

use crate::jsc_hooks::timer_all;

/// Live pipes, read by `bun:internal-for-testing` leak tests: `heapStats()` only sees the JS wrappers.
pub(crate) static LIVE_COUNT: AtomicUsize = AtomicUsize::new(0);

#[derive(bun_ptr::CellRefCounted)]
#[ref_count(destroy_box = Self::queue_free)]
pub(crate) struct WindowsNamedPipe {
    ref_count: Cell<u32>,
    /// Held until the pipe closes, or fails to open.
    pub(super) self_ref: Cell<Option<RefPtr<Self>>>,
    handle: uws::TransportHandle,
    /// `on_close` and `fail_connect` hand it to the socket's last event.
    socket: OwnedSocket,
    global_this: GlobalRef,
    is_open: Cell<bool>,
    /// In no uSockets group, so the context that opened it closes it through this when it stops.
    abort_handle: bun_jsc::AbortHandleOf<Self>,
    /// Set before the pipe opens and freed with `self`: a `handle_traffic` frame can be on the stack when the pipe closes.
    wrapper: OnceCell<SSLWrapper>,
    pub(crate) root: Cell<*mut WindowsNamedPipe>,
    pending_connect: Cell<Option<PipeConnect>>,
    /// The per-thread VM singleton outlives this struct (it is torn down only
    /// at thread exit, after every named pipe is closed), so `&'static` is the
    /// honest model here rather than a threaded lifetime.
    pub(crate) vm: &'static VirtualMachine,
    reader: BufferedReader,
    writer: StreamingWriter,
    /// Held while a write is in flight.
    inflight_write_ref: Cell<Option<RefPtr<Self>>>,

    pub(crate) event_loop_timer: EventLoopTimer,
    pub(crate) current_timeout: Cell<u32>,
    pub(crate) flags: Cell<Flags>,
}

// `close` re-enters `on_close`, which may queue the free of `this`.
bun_jsc::impl_abort_handle_owner!(WindowsNamedPipe, abort_handle, |this, _cause| {
    // SAFETY: trait contract: `this` is live.
    unsafe { &*this }.close(CloseCode::Failure)
});

/// What a new pipe is opened over.
enum Target<'a> {
    Fd(Fd),
    /// The name of the pipe to connect to.
    Path(&'a [u8]),
}

/// A ref on the socket this pipe is the transport of.
pub(crate) enum OwnedSocket {
    Tls(SocketOwnerRef<TLSSocket, true>),
    Tcp(SocketOwnerRef<TCPSocket, false>),
}

impl OwnedSocket {
    pub(crate) fn of<const SSL: bool>(socket: RefPtr<NewSocket<SSL>>) -> Self {
        let socket = socket.into_raw();
        // SAFETY: the same ref. `NewSocket<true>` is `TLSSocket` and `NewSocket<false>` is `TCPSocket`.
        unsafe {
            if SSL {
                Self::Tls(SocketOwnerRef::new(Some(RefPtr::from_raw(socket.cast()))))
            } else {
                Self::Tcp(SocketOwnerRef::new(Some(RefPtr::from_raw(socket.cast()))))
            }
        }
    }
}

/// Runs `$body`, which is generic over `NewSocket<SSL>`, with `$pipe` and its socket as `$s`.
macro_rules! match_socket {
    ($pipe:expr, |$s:ident| $body:expr) => {
        match &$pipe.socket {
            OwnedSocket::Tls(owner) => {
                let $s = $pipe.with_owner(owner);
                $body
            }
            OwnedSocket::Tcp(owner) => {
                let $s = $pipe.with_owner(owner);
                $body
            }
        }
    };
}

bitflags::bitflags! {
    #[repr(transparent)]
    #[derive(Clone, Copy, Default)]
    pub struct Flags: u8 {
        const DISCONNECTED = 1 << 0;
        const IS_CLOSED    = 1 << 1;
        /// `shutdown()` ran on a plain pipe. The write side ends once queued data drains, and reads continue.
        const SHUTDOWN_REQUESTED = 1 << 2;
        const SHUTDOWN_SENT = 1 << 3;
    }
}

impl Flags {
    #[inline]
    pub(crate) fn disconnected(self) -> bool {
        self.contains(Self::DISCONNECTED)
    }
    #[inline]
    pub(crate) fn is_closed(self) -> bool {
        self.contains(Self::IS_CLOSED)
    }
}

impl WindowsNamedPipe {
    #[inline]
    fn update_flags(&self, f: impl FnOnce(&mut Flags)) {
        let mut flags = self.flags.get();
        f(&mut flags);
        self.flags.set(flags);
    }

    #[inline]
    fn wrapper_ref(&self) -> Option<&SSLWrapper> {
        self.wrapper.get()
    }

    /// Holds a ref on `self` until the returned guard drops.
    ///
    /// `self` frees itself from a task it queues when [`on_close`] releases
    /// the connection's ref, and a VM that is being torn down releases that
    /// task at once. A callback that uses `self` after it
    /// dispatched to a handler holds this guard, so the free waits until the
    /// callback is done. `inflight_write_ref` does the same around an in-flight write,
    /// and the `PipeConnect` callback around the connect.
    ///
    /// Only for paths that cannot run after `on_close` released the
    /// connection's ref (reads stop and the wrapper goes away in
    /// `release_resources`): a ref taken at zero would queue the free twice.
    ///
    /// [`on_close`]: Self::on_close
    fn keep_alive(&self) -> RefPtr<Self> {
        // SAFETY: `root_ptr` is the live heap allocation.
        unsafe { RefPtr::init_ref(self.root_ptr()) }
    }

    fn queue_free(this: AliasableBox<Self>) {
        let event_loop = this.vm.event_loop();
        event_loop.enqueue_task(bun_jsc::Task::new::<Self>(this));
    }

    /// `owner` is the one in `self.socket`.
    fn with_owner<'a, const SSL: bool>(
        &'a self,
        owner: &'a SocketOwnerRef<NewSocket<SSL>, SSL>,
    ) -> SocketWithOwner<'a, NewSocket<SSL>, SSL> {
        // SAFETY: `owner` drops with `self`.
        unsafe { SocketWithOwner::new(owner, uws::NewSocketHandler::from_transport(&self.handle)) }
    }

    pub(crate) fn on_io(&self, event: IoEvent) {
        let _keep_alive = self.keep_alive();
        if let IoEvent::Write(_) = event {
            return self.writer.on_io(self, event);
        }
        let result = self
            .reader
            .read_chunks(self.vm.loop_ctx(), Some(event), |chunk, _| {
                self.on_read(&chunk);
                true
            });
        match result {
            ReadResult::Pending => return,
            // we received FIN but we dont allow half-closed connections right now
            ReadResult::Done => {
                match_socket!(self, |s| if let Some(owner) = s.owner().cloned() {
                    fold(owner.on_end());
                });
            }
            ReadResult::Err(err) => {
                self.on_error(bun_sys::Error::from_code(
                    err.get_errno(),
                    bun_sys::Tag::read,
                ));
            }
        }
        self.writer.close(self);
    }

    fn dispatch_writable(&self) {
        match_socket!(self, |s| NewSocket::dispatch_writable(s));
    }

    fn on_read(&self, data: &[u8]) {
        bun_output::scoped_log!(WindowsNamedPipe, "onRead ({})", data.len());
        if self.is_waiting_for_writes() {
            return;
        }
        self.reset_timeout();
        match self.wrapper_ref() {
            Some(w) => w.receive_data(&mut &*self, data),
            None => self.on_data(data),
        }
    }

    #[inline]
    fn root_ptr(&self) -> *mut WindowsNamedPipe {
        let p = self.root.get();
        debug_assert!(!p.is_null(), "WindowsNamedPipe root not recorded");
        p
    }

    /// `connectError` is the last event of a socket whose connect failed, so this pipe forgets the socket: neither `on_close`, which still fires on the asynchronous failure path, nor `Drop` touches it again.
    fn fail_connect(&self, errno: SystemErrno) {
        // Cleared before `connectError` runs JS, which may connect the same socket again through a new pipe.
        match_socket!(self, |s| if let Some(owner) = s.owner().take() {
            fold(owner.handle_connect_error(errno, 0));
        });
    }

    fn on_open(&self) {
        bun_output::scoped_log!(WindowsNamedPipe, "onOpen");
        self.is_open.set(true);
        match_socket!(self, |s| NewSocket::on_transport_open(&s));
    }

    fn on_data(&self, decoded_data: &[u8]) {
        bun_output::scoped_log!(WindowsNamedPipe, "onData ({})", decoded_data.len());
        match_socket!(self, |s| NewSocket::dispatch_data(s, decoded_data));
    }
}

impl ssl_wrapper::Handler for &WindowsNamedPipe {
    fn on_open(&mut self) {
        WindowsNamedPipe::on_open(self)
    }

    fn on_data(&mut self, decoded_data: &[u8]) {
        WindowsNamedPipe::on_data(self, decoded_data)
    }

    fn on_close(&mut self) {
        // The peer's close_notify ends what it sends. It can still read what was written before ours.
        if self.writer.has_pending_data() && self.is_waiting_for_writes() {
            return self.writer.end(*self);
        }
        WriteHandler::on_close(*self)
    }

    fn write(&mut self, encoded_data: &[u8]) -> usize {
        self.internal_write(encoded_data);
        encoded_data.len()
    }

    fn on_handshake(&mut self, handshake_success: bool, ssl_error: us_bun_verify_error_t) {
        bun_output::scoped_log!(WindowsNamedPipe, "onHandshake");
        let _keep_alive = self.keep_alive();

        match_socket!(self, |s| {
            NewSocket::dispatch_handshake(s, handshake_success as i32, ssl_error)
        });
        // Retry writes parked during the handshake; a TLS 1.2 client's completion sends nothing.
        if handshake_success && !self.is_shutdown() {
            self.dispatch_writable();
        }
    }
}

impl WindowsNamedPipe {
    fn call_write_or_end(&self, data: Option<&[u8]>, msg_more: bool) {
        if let Some(bytes) = data.filter(|bytes| !bytes.is_empty()) {
            if self.flags.get().disconnected() {
                // enqueue to be sent after connecting
                self.writer.enqueue(bytes);
            } else if self.writer.has_pending_data() || self.writer.is_done() {
                // write will enqueue the data if it cannot be sent
                let _ = self.writer.write(self, bytes);
            } else {
                let _ = self.writer.try_write(self, &[bytes]);
            }
            // ref while we have pending data
            self.writer.update_ref(self.writer.has_pending_data());
        }

        if !msg_more {
            if let Some(w) = self.wrapper_ref() {
                let _ = w.shutdown(&mut &*self, false);
            }
            self.writer.end(self);
        }
    }

    fn internal_write(&self, encoded_data: &[u8]) {
        self.reset_timeout();

        // Possible scenarios:
        // Scenario 1: will not write if is not connected yet but will enqueue the data
        // Scenario 2: will not write if a exception is thrown (will be handled by onError)
        // Scenario 3: will be queued in memory and will be flushed later
        // Scenario 4: no write/end function exists (will be handled by onError)
        self.call_write_or_end(Some(encoded_data), true);
    }

    pub(crate) fn on_timeout(&self) {
        bun_output::scoped_log!(WindowsNamedPipe, "onTimeout");

        if self.vm.script_execution_status() != bun_jsc::ScriptExecutionStatus::Running {
            return;
        }

        match_socket!(self, |s| if let Some(owner) = s.owner().cloned() {
            fold(owner.on_timeout());
        });
    }

    /// The transport of `socket`.
    pub(crate) fn create(cx: &bun_jsc::JsThread<'_>, socket: OwnedSocket) -> RefPtr<Self> {
        let global_this = GlobalRef::from(cx.global());
        let this = bun_core::heap::into_raw(Box::new(WindowsNamedPipe {
            ref_count: Cell::new(1),
            self_ref: Cell::new(None),
            handle: Default::default(),
            socket,
            vm: global_this.bun_vm(),
            global_this,
            is_open: Cell::new(false),
            abort_handle: bun_jsc::AbortHandle::for_owner::<WindowsNamedPipe>(),
            pending_connect: Cell::new(None),
            wrapper: OnceCell::new(),
            root: Cell::new(core::ptr::null_mut()),
            reader: BufferedReader::init(),
            writer: StreamingWriter::default(),
            inflight_write_ref: Cell::new(None),
            event_loop_timer: EventLoopTimer::init_paused(EventLoopTimerTag::WindowsNamedPipe),
            current_timeout: Cell::new(0),
            flags: Cell::new(Flags::DISCONNECTED),
        }));
        // SAFETY: just allocated, and nothing else has the pointer yet.
        unsafe {
            (*this).root.set(this);
            (*this).handle.set(this);
        }
        LIVE_COUNT.fetch_add(1, Ordering::Relaxed);
        // SAFETY: initialised above with a count of 1, and heap-pinned. Dropping the handle disarms it.
        let this = unsafe {
            bun_jsc::AbortHandle::arm_owner(this, cx.context());
            RefPtr::from_raw(this)
        };
        this.self_ref.set(Some(this.clone()));
        this
    }

    /// Makes a new pipe over `target` the transport of `socket`. On `Err` the socket is detached again and has had no event.
    fn attach(
        cx: &bun_jsc::JsThread<'_>,
        target: Target<'_>,
        ssl_ctx: Option<boringssl::OwnedSslCtx>,
        socket: OwnedSocket,
    ) -> Result<(), SystemErrno> {
        let pipe = Self::create(cx, socket);
        match_socket!(pipe, |s| s.attach());
        let started = match target {
            Target::Fd(fd) => pipe.open(fd, ssl_ctx),
            Target::Path(path) => pipe.connect(path, ssl_ctx),
        };
        if started.is_ok() {
            return Ok(());
        }
        match_socket!(pipe, |s| s.owner().set(None));
        pipe.self_ref.set(None);
        Err(SystemErrno::ENOENT)
    }

    /// Makes a pipe over `fd` the transport of `socket`.
    pub(crate) fn from_fd(
        cx: &bun_jsc::JsThread<'_>,
        fd: Fd,
        ssl_ctx: Option<boringssl::OwnedSslCtx>,
        socket: OwnedSocket,
    ) -> Result<(), SystemErrno> {
        Self::attach(cx, Target::Fd(fd), ssl_ctx, socket)
    }

    /// Makes a pipe that connects to `path` the transport of `socket`.
    pub(crate) fn from_path(
        cx: &bun_jsc::JsThread<'_>,
        path: &[u8],
        ssl_ctx: Option<boringssl::OwnedSslCtx>,
        socket: OwnedSocket,
    ) -> Result<(), SystemErrno> {
        Self::attach(cx, Target::Path(path), ssl_ctx, socket)
    }

    fn on_connect(&self, result: bun_sys::Result<Pipe>) {
        let pipe = match result {
            Ok(pipe) => pipe,
            Err(err) => {
                // The writer has no source to close, so it does not report `on_close`.
                self.on_error(err);
                return self.on_close();
            }
        };
        self.start(pipe);
        self.flush();
        // With nothing queued, no `on_write(Drained)` follows to send a shutdown requested before the connect.
        self.send_shutdown_if_drained();
    }

    pub(crate) fn accept(&self, pipe: Pipe, ssl_ctx: Option<boringssl::OwnedSslCtx>) {
        self.init_tls_wrapper(ssl_ctx, TlsRole::Server);
        self.start(pipe);
    }

    fn open(&self, fd: Fd, ssl_ctx: Option<boringssl::OwnedSslCtx>) -> bun_sys::Result<()> {
        self.init_tls_wrapper(ssl_ctx, TlsRole::Client);
        let pipe = Pipe::open_duplex(self.vm.uws_loop().port(), fd)?;
        self.on_connect(Ok(pipe));
        Ok(())
    }

    fn connect(&self, path: &[u8], ssl_ctx: Option<boringssl::OwnedSslCtx>) -> bun_sys::Result<()> {
        self.init_tls_wrapper(ssl_ctx, TlsRole::Client);
        let this = self.keep_alive();
        let port = self.vm.uws_loop().port();
        let queues = &crate::jsc_hooks::runtime_state_of(self.vm).pipe_connect_queues;
        let pending_connect = PipeConnect::start(port, queues, path, move |result| {
            this.pending_connect.take();
            this.on_connect(result);
        })?;
        self.pending_connect.set(Some(pending_connect));
        Ok(())
    }

    /// Makes the TLS engine if `ssl_ctx` asks for one.
    fn init_tls_wrapper(&self, ssl_ctx: Option<boringssl::OwnedSslCtx>, role: TlsRole) {
        let Some(ctx) = ssl_ctx else { return };
        self.wrapper
            .get_or_init(|| SSLWrapper::init_with_ctx(ctx, role));
    }

    fn start(&self, pipe: Pipe) {
        self.update_flags(|f| f.remove(Flags::DISCONNECTED));
        pipe.update_ref(false);
        let owner = Owner::new(PollTag::WindowsNamedPipe, self.root_ptr().cast());
        // SAFETY: `owner` points to `self`, which is heap-allocated.
        unsafe {
            self.reader.set_owner(owner);
            self.writer.set_owner(owner);
        }
        self.reader.set_pipe(pipe.clone());
        self.writer.start_with_pipe(self, pipe);
        // A failed write of the queued data has already closed the pipe.
        if !self.reader.has_source() {
            return;
        }
        if let Err(err) = self.reader.start_with_current_source() {
            return self.on_error(err);
        }
        match self.wrapper_ref() {
            // trigger onOpen and start the handshake
            Some(w) => w.start(&mut &*self),
            None => self.on_open(),
        }
    }

    /// The close_notify of both sides is through, and the pipe closes once everything is written. No error is reported until then.
    fn is_waiting_for_writes(&self) -> bool {
        self.wrapper_ref()
            .is_some_and(|wrapper| wrapper.is_closed())
            && !self.flags.get().is_closed()
    }

    fn close_pipe(&self) {
        if let Some(w) = self.wrapper_ref() {
            let _ = w.shutdown(&mut &*self, false);
        }
        if self.writer.submit_queued_early().is_err() {
            return self.close_after_failed_write();
        }
        self.writer.end(self);
    }

    fn submit_queued_early(&self) {
        if let Err(err) = self.writer.submit_queued_early() {
            let _keep_alive = self.keep_alive();
            self.on_error(err);
            self.close_after_failed_write();
        }
    }

    /// For a write that failed as it was submitted early. No event follows for it.
    fn close_after_failed_write(&self) {
        let _keep_alive = self.keep_alive();
        self.writer.close(self);
        self.set_has_inflight_write(false);
    }

    /// `writer.end()` would close the read side too and drop the peer's reply.
    fn send_shutdown_if_drained(&self) {
        let flags = self.flags.get();
        if !flags.contains(Flags::SHUTDOWN_REQUESTED)
            || flags.contains(Flags::SHUTDOWN_SENT)
            || flags.is_closed()
            || flags.disconnected()
            || self.writer.has_pending_data()
        {
            return;
        }
        self.update_flags(|f| f.insert(Flags::SHUTDOWN_SENT));
        if self.reader.has_source() {
            self.writer.shutdown_pipe();
        } else {
            self.writer.end(self);
        }
    }

    pub(crate) fn reset_timeout(&self) {
        self.set_timeout_in_milliseconds(self.current_timeout.get());
    }

    pub(crate) fn set_timeout_in_milliseconds(&self, ms: c_uint) {
        self.event_loop_timer.disarm();
        self.current_timeout.set(ms);

        // if the interval is 0 means that we stop the timer
        if ms == 0 {
            return;
        }

        // reschedule the timer
        let next = timespec::ms_from_now(bun_core::TimespecMockMode::ForceRealTime, ms as i64);
        self.event_loop_timer.next.set(next);
        timer_all().insert(&raw const self.event_loop_timer);
    }

    /// Free internal resources, it can be called multiple times.
    // Private idempotent helper invoked from on_close and Drop.
    // Owned fields (writer, wrapper) free themselves via their own Drop impls; only
    // the side effects (timer cancel, close, take()) remain explicit here.
    fn release_resources(&self) {
        bun_output::scoped_log!(WindowsNamedPipe, "deinit");
        // clear the timer
        self.set_timeout(0);
        // After a TLS close_notify the pipe is still open.
        self.reader.deinit();
        self.writer.close_without_reporting(self);
        self.writer.discard_queued();
        if let Some(w) = self.wrapper_ref() {
            w.deinit();
        }
    }
}

impl Transport for WindowsNamedPipe {
    fn is_closed(&self) -> bool {
        let flags = self.flags.get();
        flags.is_closed() || (flags.disconnected() && self.wrapper_ref().is_none())
    }

    fn is_established(&self) -> bool {
        !self.flags.get().disconnected() && !self.is_closed()
    }

    fn is_shutdown(&self) -> bool {
        if let Some(wrapper) = self.wrapper_ref() {
            return wrapper.is_write_shutdown();
        }

        let flags = self.flags.get();
        flags.disconnected() || flags.contains(Flags::SHUTDOWN_REQUESTED) || self.writer.is_done()
    }

    fn write(&self, data: &[u8]) -> (i32, i32) {
        bun_output::scoped_log!(WindowsNamedPipe, "write (len: {})", data.len());
        if let Some(w) = self.wrapper_ref() {
            let written = w.write_data(&mut &*self, data).unwrap_or(0);
            return (i32::try_from(written).expect("int cast"), 0);
        }
        self.internal_write(data);
        (i32::try_from(data.len()).expect("int cast"), 0)
    }

    fn raw_write(&self, encoded_data: &[u8]) -> i32 {
        self.internal_write(encoded_data);
        i32::try_from(encoded_data.len()).expect("int cast")
    }

    fn unwritten_len(&self) -> u32 {
        u32::try_from(self.writer.buffered_len()).unwrap_or(u32::MAX)
    }

    /// A failed write reports its error, and TLS dispatches reads, before it returns.
    fn write_runs_js(&self) -> bool {
        true
    }

    fn shutdown(&self) {
        if let Some(w) = self.wrapper_ref() {
            let _ = w.shutdown(&mut &*self, false);
            return self.submit_queued_early();
        }
        let flags = self.flags.get();
        if flags.contains(Flags::SHUTDOWN_REQUESTED) || flags.is_closed() {
            return;
        }
        self.update_flags(|f| f.insert(Flags::SHUTDOWN_REQUESTED));
        self.submit_queued_early();
        self.send_shutdown_if_drained();
    }

    /// Cancels a pending connect, which `on_connect` reports as `ECANCELED`, or else closes the pipe.
    fn close(&self, code: CloseCode) {
        let Some(pending_connect) = self.pending_connect.take() else {
            if code == CloseCode::Normal {
                return self.close_pipe();
            }
            // What is not written yet is dropped, and a close_notify behind it would say that the stream is whole.
            if !self.writer.has_pending_data()
                && let Some(w) = self.wrapper_ref()
            {
                let _ = w.shutdown(&mut &*self, false);
            }
            return self.writer.close(self);
        };
        let _keep_alive = self.keep_alive();
        drop(pending_connect);
        self.on_connect(Err(bun_sys::Error::from_code(
            bun_sys::E::ECANCELED,
            bun_sys::Tag::connect,
        )));
    }

    fn pause_stream(&self) -> bool {
        self.reader.pause();
        self.reader.has_source() || self.pending_connect.is_some()
    }

    fn resume_stream(&self) -> bool {
        let has_source = self.reader.has_source();
        if has_source {
            let _ = self.reader.unpause();
        }
        has_source
    }

    fn shutdown_read(&self) {
        if let Some(wrapper) = self.wrapper_ref() {
            wrapper.shutdown_read();
        } else {
            self.reader.pause();
        }
    }

    fn flush(&self) {
        if let Some(w) = self.wrapper_ref() {
            w.flush(&mut &*self);
        }
        if !self.flags.get().disconnected() {
            let _ = self.writer.flush(self);
        }
    }

    fn set_timeout(&self, seconds: c_uint) {
        bun_output::scoped_log!(WindowsNamedPipe, "setTimeout({})", seconds);
        self.set_timeout_in_milliseconds(seconds.saturating_mul(1000));
    }

    fn ssl(&self) -> Option<*mut boringssl::SSL> {
        Some(self.wrapper_ref()?.ssl()?.as_ptr())
    }
}

impl Drop for WindowsNamedPipe {
    fn drop(&mut self) {
        LIVE_COUNT.fetch_sub(1, Ordering::Relaxed);
        self.release_resources();
    }
}

impl bun_event_loop::Taskable for WindowsNamedPipe {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::WindowsNamedPipe;
    type Payload = AliasableBox<Self>;
    fn release_unrun(_: Self::Payload) {}
    /// A socket's own hop. Its handlers carry their context.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl WriteHandler for WindowsNamedPipe {
    fn on_write(&self, amount: usize, status: WriteStatus) {
        bun_output::scoped_log!(
            WindowsNamedPipe,
            "onWrite {} {}",
            amount,
            match status {
                WriteStatus::Pending => "pending",
                WriteStatus::Drained => "drained",
                WriteStatus::EndOfFile => "end_of_file",
            }
        );

        match status {
            WriteStatus::Pending => {}
            WriteStatus::Drained => {
                // unref after sending all data
                self.writer.update_ref(false);
                self.send_shutdown_if_drained();
            }
            WriteStatus::EndOfFile => {
                // The owner of a socket that only the peer has ended still waits for this.
                self.dispatch_writable();
                // we send FIN so we close after this
                self.writer.close(self);
            }
        }
    }

    fn on_error(&self, err: bun_sys::Error) {
        bun_output::scoped_log!(WindowsNamedPipe, "onError");
        let _keep_alive = self.keep_alive();
        if !self.is_open.get() {
            self.fail_connect(SystemErrno::from_raw(err.errno));
        } else if !self.is_waiting_for_writes() {
            match_socket!(self, |s| if let Some(owner) = s.owner().cloned() {
                fold(owner.handle_error(err.to_js(&self.global_this)));
            });
        }
        self.close_pipe();
    }

    fn on_close(&self) {
        bun_output::scoped_log!(WindowsNamedPipe, "onClose");
        self.reader.deinit();
        let _pending_connect = self.pending_connect.take();
        if !self.flags.get().is_closed() {
            self.update_flags(|f| f.set(Flags::IS_CLOSED, true)); // only call onClose once
            match_socket!(self, |s| if let Some(owner) = s.owner().take() {
                fold(owner.on_close(s.socket(), 0));
            });
            self.release_resources();
            self.self_ref.set(None);
        }
    }

    fn on_writable(&self) {
        bun_output::scoped_log!(WindowsNamedPipe, "onWritable");
        // flush pending data
        self.flush();
        // call onWritable (will flush on demand)
        self.dispatch_writable();
    }

    fn set_has_inflight_write(&self, value: bool) {
        self.inflight_write_ref
            .set(value.then(|| self.keep_alive()));
    }
}
