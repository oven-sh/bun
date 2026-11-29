use core::cell::Cell;
use core::ffi::c_void;
use core::ptr;
use core::sync::atomic::{AtomicUsize, Ordering};

use crate::dispatch::fold;
use crate::socket::SSLConfig;
use crate::socket::windows_named_pipe::{Handlers as NamedPipeHandlers, WindowsNamedPipe};
use crate::socket::{NewSocket, TCPSocket, TLSSocket};
use bun_boringssl_sys as boringssl;
use bun_core::ZStr;
use bun_event_loop::Task;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{GlobalRef, SysErrorJsc};
use bun_ptr::{AliasableBox, RefPtr};
use bun_sys::{self, Error as SysError, Fd, SystemErrno};
use bun_uws::{
    self as uws, SocketOwner as _, SocketOwnerRef, SocketWithOwner, us_bun_verify_error_t,
};

bun_output::declare_scope!(WindowsNamedPipeContext, visible);

/// Live contexts, read by `bun:internal-for-testing` leak tests: `heapStats()`
/// only sees the JS wrappers, and a failed connect lets those be collected
/// while the context (and its ref on the native socket) stays behind.
pub(crate) static LIVE_COUNT: AtomicUsize = AtomicUsize::new(0);

#[derive(bun_ptr::CellRefCounted)]
#[ref_count(destroy_box = schedule_deinit)]
pub(crate) struct WindowsNamedPipeContext {
    // Intrusive refcount; on zero → `schedule_deinit` (deferred free), not
    // immediate `Box::from_raw`.
    ref_count: Cell<u32>,
    /// Held until the pipe closes, or fails to open.
    pub(super) self_ref: Cell<Option<RefPtr<Self>>>,
    /// `on_close` and `fail_connect` hand it to the socket's last event. Drops before `named_pipe`.
    socket: OwnedSocket,
    /// `pub(super)` so `WindowsNamedPipeListeningContext::on_client_connect`
    /// (sibling module) can call `get_accepted_by` on the freshly-created
    /// client.
    pub(super) named_pipe: WindowsNamedPipe,

    vm: &'static VirtualMachine,
    global_this: GlobalRef,
    is_open: bool,
    /// A socket over a Windows named pipe is in no uSockets group: the context
    /// that opened it closes it through this owner when it stops.
    abort_handle: bun_jsc::AbortHandle,
}

bun_jsc::impl_abort_handle_owner!(WindowsNamedPipeContext, abort_handle, |this, _cause| {
    // SAFETY: trait contract — `this` is live; `close` re-enters `on_close`,
    // which may free `this`.
    unsafe { (*ptr::addr_of_mut!((*this).named_pipe)).close_or_cancel_connect() }
});

/// Not freed in place: `WindowsNamedPipe::on_close` uses the pipe after `on_close` returns.
fn schedule_deinit(this: AliasableBox<WindowsNamedPipeContext>) {
    let vm = this.vm;
    vm.enqueue_task(Task::new::<WindowsNamedPipeContext>(this));
}

/// The ref a pipe holds on the socket it carries.
pub(crate) enum OwnedSocket {
    Tls(SocketOwnerRef<TLSSocket, true>),
    Tcp(SocketOwnerRef<TCPSocket, false>),
}

impl OwnedSocket {
    pub(crate) fn tls(socket: RefPtr<TLSSocket>) -> Self {
        Self::Tls(SocketOwnerRef::new(Some(socket)))
    }

    pub(crate) fn tcp(socket: RefPtr<TCPSocket>) -> Self {
        Self::Tcp(SocketOwnerRef::new(Some(socket)))
    }
}

/// Runs `$body`, which is generic over `NewSocket<SSL>`, with the pipe of `$context` and its socket as `$s`.
macro_rules! match_socket {
    ($context:expr, |$s:ident| $body:expr) => {
        match WindowsNamedPipeContext::pipe_with_owner($context) {
            PipeWithOwner::Tls($s) => $body,
            PipeWithOwner::Tcp($s) => $body,
        }
    };
}

enum PipeWithOwner<'a> {
    Tls(SocketWithOwner<'a, TLSSocket, true>),
    Tcp(SocketWithOwner<'a, TCPSocket, false>),
}

// ── NamedPipeHandlers callbacks ──────────────────────────────────────────────
impl WindowsNamedPipeContext {
    fn pipe_with_owner(&self) -> PipeWithOwner<'_> {
        // SAFETY: the opaque handle stands for `named_pipe`, and `socket` drops before it.
        unsafe {
            let pipe = uws::InternalSocket::Pipe(&*ptr::from_ref(&self.named_pipe).cast());
            match &self.socket {
                OwnedSocket::Tls(s) => {
                    PipeWithOwner::Tls(SocketWithOwner::new(s, uws::SocketTLS::from_any(pipe)))
                }
                OwnedSocket::Tcp(s) => {
                    PipeWithOwner::Tcp(SocketWithOwner::new(s, uws::SocketTCP::from_any(pipe)))
                }
            }
        }
    }

    fn on_open(this: *mut Self) {
        // SAFETY: `this` is the ctx ptr registered in `create()`, and a task frees it.
        let this = unsafe {
            (*this).is_open = true;
            &*this
        };
        match_socket!(this, |s| NewSocket::on_duplex_or_pipe_open(&s));
    }

    fn on_data(this: *mut Self, decoded_data: &[u8]) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        match_socket!(this, |s| NewSocket::dispatch_data(s, decoded_data));
    }

    fn on_session(this: *mut Self, session: &[u8]) {
        // Only the TLS wrapper parks sessions; the TCP arm can never get here.
        // SAFETY: see `on_open`.
        if let OwnedSocket::Tls(s) = unsafe { &(*this).socket }
            && let Some(s) = s.cloned()
        {
            fold(s.on_session(session));
        }
    }

    fn server_identity(
        this: *mut Self,
        ssl: &mut bun_boringssl_sys::SSL,
    ) -> bun_boringssl::ServerIdentity {
        // SAFETY: see `on_open`. A name check runs no script and closes nothing.
        unsafe {
            match &(*this).socket {
                OwnedSocket::Tls(s) => s.with_owner(|s| s.server_identity(ssl)),
                OwnedSocket::Tcp(_) => None,
            }
        }
        .unwrap_or(bun_boringssl::ServerIdentity::Unchecked)
    }

    fn on_keylog(this: *mut Self, line: &[u8]) {
        // SAFETY: see `on_open`.
        if let OwnedSocket::Tls(s) = unsafe { &(*this).socket }
            && let Some(s) = s.cloned()
        {
            fold(s.on_keylog(line));
        }
    }

    fn on_handshake(this: *mut Self, success: bool, ssl_error: us_bun_verify_error_t) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        match_socket!(this, |s| {
            NewSocket::dispatch_handshake(s, success as i32, ssl_error)
        });
    }

    fn on_end(this: *mut Self) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        match_socket!(this, |s| if let Some(owner) = s.owner().cloned() {
            fold(owner.on_end(s.socket()));
        });
    }

    fn on_writable(this: *mut Self) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        match_socket!(this, |s| NewSocket::dispatch_writable(s));
    }

    fn on_error(this: *mut Self, err: &SysError) {
        // SAFETY: see `on_open`.
        let context = unsafe { &*this };
        if context.is_open {
            match_socket!(context, |s| if let Some(owner) = s.owner().cloned() {
                fold(owner.handle_error(err.to_js(&context.global_this)));
            });
        } else {
            context.fail_connect(err.errno as i32);
        }
    }

    /// `connectError` is the socket's last event: a later `on_close` of the pipe finds no socket.
    fn fail_connect(&self, errno: i32) {
        // Taken before `connectError` runs JS, which may connect the same socket again through a new context.
        match_socket!(self, |s| if let Some(owner) = s.owner().take() {
            fold(owner.handle_connect_error(errno, 0));
        });
    }

    fn on_timeout(this: *mut Self) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        match_socket!(this, |s| if let Some(owner) = s.owner().cloned() {
            fold(owner.on_timeout());
        });
    }

    fn on_close(this: *mut Self) {
        // SAFETY: see `on_open`.
        let this = unsafe { &*this };
        let _self_ref = this.self_ref.take();
        match_socket!(this, |s| if let Some(owner) = s.owner().take() {
            fold(owner.on_close(s.socket(), 0));
        });
    }

    fn fail_open(self: &RefPtr<Self>) {
        let _self_ref = self.self_ref.take();
        self.fail_connect(SystemErrno::ENOENT as i32);
    }

    pub(crate) fn create(cx: &bun_jsc::JsThread<'_>, socket: OwnedSocket) -> RefPtr<Self> {
        let global_this = GlobalRef::from(cx.global());
        let vm: &'static VirtualMachine = global_this.bun_vm();
        let this: *mut WindowsNamedPipeContext = bun_core::heap::into_raw(Box::<
            core::mem::MaybeUninit<WindowsNamedPipeContext>,
        >::new_uninit())
        .cast();

        // named_pipe owns the pipe (PipeWriter owns the pipe and will close and deinit it)
        // Non-capturing closures coerce to `fn(*mut c_void, …)`; each casts the
        // erased ctx ptr back to `*mut Self`.
        let handlers = NamedPipeHandlers {
            ctx: this.cast::<c_void>(),
            on_open: |p| Self::on_open(p.cast::<Self>()),
            on_data: |p, d| Self::on_data(p.cast::<Self>(), d),
            on_handshake: |p, ok, err| Self::on_handshake(p.cast::<Self>(), ok, err),
            on_end: |p| Self::on_end(p.cast::<Self>()),
            on_writable: |p| Self::on_writable(p.cast::<Self>()),
            on_error: |p, e| Self::on_error(p.cast::<Self>(), &e),
            on_timeout: |p| Self::on_timeout(p.cast::<Self>()),
            on_close: |p| Self::on_close(p.cast::<Self>()),
            on_session: |p, d| Self::on_session(p.cast::<Self>(), d),
            on_keylog: |p, d| Self::on_keylog(p.cast::<Self>(), d),
            server_identity: |p, ssl| Self::server_identity(p.cast::<Self>(), ssl),
        };
        let named_pipe = WindowsNamedPipe::new(handlers, vm);
        // SAFETY: `this` is freshly allocated uninit storage exclusively owned here; we write
        // every field exactly once before any read.
        unsafe {
            ptr::write(
                this,
                WindowsNamedPipeContext {
                    ref_count: Cell::new(1),
                    self_ref: Cell::new(None),
                    socket,
                    named_pipe,
                    vm,
                    global_this,
                    is_open: false,
                    abort_handle: bun_jsc::AbortHandle::for_owner::<WindowsNamedPipeContext>(),
                },
            );
            (*ptr::addr_of_mut!((*this).named_pipe))
                .root
                .set(ptr::addr_of_mut!((*this).named_pipe));
        }
        LIVE_COUNT.fetch_add(1, Ordering::Relaxed);

        // SAFETY: initialised above with a count of 1, heap-pinned; disarmed when freed.
        let this = unsafe {
            bun_jsc::AbortHandle::arm_owner(this, cx.context());
            RefPtr::from_raw(this)
        };
        this.self_ref.set(Some(this.clone()));
        this
    }

    /// `owned_ctx` is moved into `named_pipe.open`. Prefer it over `ssl_config` so a
    /// memoised `tls.createSecureContext` reaches this path with its trust store intact —
    /// on this branch `[buntls]` returns `{secureContext}` only, so `ssl_config`
    /// alone would be empty.
    pub(crate) fn open(
        cx: &bun_jsc::JsThread<'_>,
        fd: Fd,
        ssl_config: Option<SSLConfig>,
        owned_ctx: Option<boringssl::OwnedSslCtx>,
        socket: OwnedSocket,
    ) {
        // TODO: reuse the same context for multiple connections when possibles

        let this = WindowsNamedPipeContext::create(cx, socket);
        // On `Ok`, `socket` has had its `on_open`, which hands it the pipe, or its connect error.
        if this.named_pipe.open(fd, ssl_config, owned_ctx).is_err() {
            this.fail_open();
        }
    }

    /// See `open` for `owned_ctx` ownership.
    pub(crate) fn connect(
        cx: &bun_jsc::JsThread<'_>,
        path: &[u8],
        ssl_config: Option<SSLConfig>,
        owned_ctx: Option<boringssl::OwnedSslCtx>,
        socket: OwnedSocket,
    ) {
        // TODO: reuse the same context for multiple connections when possibles

        let this = WindowsNamedPipeContext::create(cx, socket);
        let named_pipe = &this.named_pipe;

        let connecting = if path[path.len() - 1] == 0 {
            // is already null terminated
            let slice_z = ZStr::from_slice_with_nul(path);
            named_pipe.connect(slice_z, ssl_config, owned_ctx)
        } else {
            named_pipe.connect(&bun_paths::Path::from(path), ssl_config, owned_ctx)
        };
        if connecting.is_err() {
            return this.fail_open();
        }
        match_socket!(&this, |s| s.attach());
    }
}

impl Drop for WindowsNamedPipeContext {
    fn drop(&mut self) {
        bun_output::scoped_log!(WindowsNamedPipeContext, "deinit");
        LIVE_COUNT.fetch_sub(1, Ordering::Relaxed);
    }
}

impl bun_event_loop::Taskable for WindowsNamedPipeContext {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::WindowsNamedPipeContext;
    type Payload = AliasableBox<Self>;
    fn release_unrun(_: Self::Payload) {}
    /// A socket's own hop; its handlers carry their context.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}
