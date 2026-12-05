use core::cell::{Cell, OnceCell, RefCell};
use core::ffi::{CStr, c_int, c_void};
use core::marker::{PhantomData, PhantomPinned};
use core::ptr;
use core::sync::atomic::AtomicUsize;
use std::rc::Rc;

use bun_boringssl_sys::OwnedSslCtx;
use bun_core::{ZBox, ZStr};
use bun_http_types::Method::Method;
use bun_http1::request::RequestOptions;

use crate::http1::events::{NODE_TCP, NODE_TLS, TCP, TLS};
use crate::http1::{Connection, Routes};
use crate::request::Handler;
use crate::response::Response;
use crate::socket_group::VTable;
use crate::web_socket::{UpgradeRoute, WebSocketHandler, WebSocketUpgradeServer, WebSockets};
use crate::{
    AnyRequest, AnyResponse, CloseCode, LIBUS_LISTEN_DEFER_ACCEPT, LIBUS_SOCKET_DESCRIPTOR,
    ListenTarget, Loop, OwnedListenSocket, Request, SocketGroup, SocketKind, WebSocketBehavior,
    thunk, us_socket_t, uws_res,
};
use bun_ptr::{AnyRefCounted, RefPtr};

#[derive(Clone, Copy)]
pub enum ConnectionChange {
    /// Before the TLS handshake.
    Accepted,
    /// It has closed, has another owner, or only lingers.
    Gone,
    /// See `uws_res::park`.
    Parked,
    Unparked,
    ParkedGone,
}

type OnConnectionChange = fn(*mut c_void, ConnectionChange);
type OnAccept = fn(*mut c_void, &us_socket_t);
type OnClientError = fn(*mut c_void, &us_socket_t, u8, &[u8]);

/// Behind a pointer, so that a program without HTTP/2 can be trimmed.
pub(crate) trait Http2App {
    /// `preface_len` bytes of the preface came before `data`.
    fn adopt(&self, res: &uws_res, parent: &Context, preface_len: usize, data: &[u8]);
    fn close_all(&self, thread_ends: bool);
    fn close_idle(&self, close_when_idle: bool) -> usize;
}

pub(crate) struct Http2 {
    pub(crate) app: Rc<dyn Http2App>,
    pub(crate) allows_http1: bool,
}

pub(crate) struct Context {
    group: SocketGroup,
    pub(crate) request_options: Cell<RequestOptions>,
    pub(crate) answers_expect: Cell<bool>,
    pub(crate) allows_half_open: Cell<bool>,
    pub(crate) idle_timeout: Cell<u8>,
    pub(crate) max_request_body_size: Cell<u64>,
    pub(crate) routes: Routes,
    pub(crate) http2: OnceCell<Http2>,
    on_connection_change: Cell<Option<(OnConnectionChange, *mut c_void)>>,
    pub(crate) on_accept: Cell<Option<(OnAccept, *mut c_void)>>,
    pub(crate) on_client_error: Cell<Option<(OnClientError, *mut c_void)>>,
    web_sockets: WebSockets,
    ssl_ctx: Option<OwnedSslCtx>,
    /// For listeners to come.
    server_names: RefCell<Vec<ServerName>>,
}

struct ServerName {
    pattern: ZBox,
    ssl_ctx: OwnedSslCtx,
    has_own_client_auth: bool,
}

impl Context {
    pub(crate) fn report(&self, change: ConnectionChange) {
        if let Some((handler, user_data)) = self.on_connection_change.get() {
            handler(user_data, change);
        }
    }

    pub(crate) fn report_client_error(&self, socket: &us_socket_t, error: u8, data: &[u8]) {
        if let Some((handler, user_data)) = self.on_client_error.get() {
            handler(user_data, socket, error, data);
        }
    }

    fn init_group(&self, vtable: &'static VTable<uws_res>) {
        assert!(self.group.is_empty());
        let owner = ptr::from_ref(self).cast_mut().cast();
        // SAFETY: only the pointee types of the `unsafe fn` entries differ.
        let vtable = unsafe { &*ptr::from_ref(vtable).cast() };
        // SAFETY: its server drops it after its listeners, outside of a tick or at exit, once it has closed the sockets.
        unsafe { self.group.init(Loop::get(), Some(vtable), owner) };
    }

    fn update_request_options(&self, f: impl FnOnce(&mut RequestOptions)) {
        let mut options = self.request_options.get();
        f(&mut options);
        self.request_options.set(options);
    }

    /// A handler that runs under the iteration can close the others.
    fn open_connections(&self) -> impl Iterator<Item = &uws_res> {
        (self.group.sockets().into_iter())
            // SAFETY: they are in the group.
            .map(|socket| unsafe { uws_res::of(socket) })
            .filter(|res| !res.is_closed_or_upgraded())
    }

    fn close(&self, thread_ends: bool) {
        Loop::get().internal_loop_data.keeping_closed_sockets(|| {
            // The close of the group looks like the end of a whole stream.
            for res in self.open_connections() {
                if (res.is_ssl() && !(res.has_responded() && res.has_fully_drained()))
                    || res.is_close_delimited_and_unfinished()
                {
                    res.raw().close(CloseCode::failure);
                }
            }
            match thread_ends {
                true => self.group.close_all_as_thread_ends(),
                false => self.group.close_all(),
            }
            self.web_sockets.close(thread_ends);
            if let Some(http2) = self.http2.get() {
                http2.app.close_all(thread_ends);
            }
        });
    }

    fn close_idle_connections(&self, close_when_idle: bool) -> usize {
        let mut closed = 0;
        Loop::get().internal_loop_data.keeping_closed_sockets(|| {
            for res in self.open_connections() {
                // A program that exits once `stop()` resolves would reset what the kernel has not delivered.
                if res.close_if_idle(close_when_idle) {
                    closed += 1;
                } else if close_when_idle {
                    res.close_when_idle();
                }
            }
        });
        if close_when_idle {
            for socket in self.group.low_priority_sockets() {
                // SAFETY: it is in the group.
                unsafe { uws_res::of(socket) }.close_when_idle();
            }
        }
        let http2 = self.http2.get();
        closed + http2.map_or(0, |http2| http2.app.close_idle(close_when_idle))
    }
}

/// Opaque handle to the [`Context`] of an [`OwnedApp`]. Always used via `*mut App<SSL>`.
#[repr(C)]
pub struct App<const SSL: bool> {
    _p: core::cell::UnsafeCell<[u8; 0]>,
    _m: PhantomData<(*mut u8, PhantomPinned)>,
}

pub struct OwnedApp<const SSL: bool>(Rc<Context>);

impl<const SSL: bool> OwnedApp<SSL> {
    /// `ctx` is what every accepted socket starts from, verify mode included. `Some` exactly when `SSL`.
    pub fn new(ctx: Option<&OwnedSslCtx>) -> Self {
        debug_assert_eq!(SSL, ctx.is_some());
        let context = Rc::new(Context {
            group: SocketGroup::default(),
            request_options: Cell::new(RequestOptions {
                max_header_size: 0,
                max_headers_count: 0,
                requires_host: true,
                has_lenient_values: false,
                has_lenient_transfer_encoding: false,
            }),
            answers_expect: Cell::new(true),
            allows_half_open: Cell::new(false),
            idle_timeout: Cell::new(0),
            max_request_body_size: Cell::new(u64::MAX),
            routes: Routes::default(),
            http2: OnceCell::new(),
            on_connection_change: Cell::new(None),
            on_accept: Cell::new(None),
            on_client_error: Cell::new(None),
            web_sockets: WebSockets::default(),
            ssl_ctx: ctx.cloned(),
            server_names: RefCell::default(),
        });
        context.init_group(if SSL { &TLS } else { &TCP });
        Self(context)
    }

    pub fn as_ptr(&self) -> *mut App<SSL> {
        Rc::as_ptr(&self.0).cast_mut().cast()
    }
}

impl<const SSL: bool> App<SSL> {
    const SOCKET_KIND: SocketKind = match SSL {
        true => SocketKind::UwsHttpTls,
        false => SocketKind::UwsHttp,
    };

    fn context(&self) -> &Context {
        // SAFETY: from `OwnedApp::as_ptr`, which its holder keeps for as long as it uses this.
        unsafe { &*self._p.get().cast() }
    }

    /// All but the listeners.
    pub fn close(&mut self) {
        self.context().close(false);
    }

    /// [`close`](Self::close) for a thread that ends: see `thread_ends` in libusockets.h.
    pub fn close_as_thread_ends(&mut self) {
        self.context().close(true);
    }

    pub fn web_sockets(&mut self) -> &WebSockets {
        &self.context().web_sockets
    }

    fn routes(&mut self) -> &Routes {
        &self.context().routes
    }

    pub fn enable_node_http(&mut self) {
        (self.context()).init_group(if SSL { &NODE_TLS } else { &NODE_TCP });
        (self.context()).update_request_options(|options| options.requires_host = false);
    }

    pub fn set_using_custom_expect_handler(&mut self, value: bool) {
        self.context().answers_expect.set(!value);
    }

    pub(crate) fn attach_http2(&mut self, http2: Http2) {
        let context = self.context();
        debug_assert!(context.http2.get().is_none() && context.group.is_empty());
        context.http2.get_or_init(|| http2);
    }

    /// Close every HTTP connection that is idle (no request being received, no
    /// response in flight). With `close_when_idle`, connections that are busy
    /// right now are additionally marked to close as soon as their in-flight
    /// work completes. Never touches WebSockets or the listen socket.
    /// Returns the number of connections closed.
    pub fn close_idle_connections(&mut self, close_when_idle: bool) -> usize {
        self.context().close_idle_connections(close_when_idle)
    }

    pub fn set_flags(&mut self, lenient_http_flags: u8, http_allow_half_open: bool) {
        self.context().update_request_options(|options| {
            options.has_lenient_values = lenient_http_flags & 1 != 0;
            options.has_lenient_transfer_encoding = lenient_http_flags & 2 != 0;
        });
        self.context().allows_half_open.set(http_allow_half_open);
    }

    /// Seconds a connection may stay silent before it is closed, 0 for never. `Response::timeout` overrides it for one request.
    pub fn set_idle_timeout(&mut self, seconds: u8) {
        self.context().idle_timeout.set(seconds);
    }

    pub fn set_max_request_body_size(&mut self, max_request_body_size: u64) {
        (self.context().max_request_body_size).set(max_request_body_size);
    }

    pub fn set_max_http_header_size(&mut self, max_header_size: u64) {
        (self.context()).update_request_options(|options| options.max_header_size = max_header_size)
    }

    pub fn set_max_headers_count(&mut self, max_headers_count: u32) {
        (self.context())
            .update_request_options(|options| options.max_headers_count = max_headers_count)
    }

    pub fn clear_routes(&mut self) {
        let routes = self.routes();
        routes.requests.clear();
        routes.upgrades.take();
    }

    // ─────────────────────────────────────────────────────────────────────
    // RouteHandler
    //
    // Rust cannot accept a `fn` as a const-generic parameter, so a type-safe
    // shim cannot be monomorphized here without a macro. We expose the raw
    // C handler type directly; callers supply their own `extern "C" fn` (or a
    // future `route_handler!` macro generates one). The shape of that shim is:
    //
    //   extern "C" fn handle<U, const SSL: bool>(
    //       res: *mut uws_res,
    //       req: *mut Request,
    //       user_data: *mut c_void,
    //   ) {
    //       let user_data = unsafe { &mut *(user_data as *mut U) };
    //       HANDLER(user_data, unsafe { &mut *req }, unsafe { &mut *(res as *mut Response<SSL>) });
    //   }
    // ─────────────────────────────────────────────────────────────────────

    pub fn any(
        &mut self,
        pattern: &[u8],
        handler: Handler<uws_res, Request>,
        user_data: *mut c_void,
    ) {
        (self.routes().requests).add(None, pattern, handler, user_data);
    }

    pub fn method(
        &mut self,
        method_: Method,
        pattern: &[u8],
        handler: Handler<uws_res, Request>,
        user_data: *mut c_void,
    ) {
        (self.routes().requests).add(Some(method_), pattern, handler, user_data);
    }

    /// [`method`](Self::method) with an intrusively-refcounted `U` as the
    /// route userdata. The registrant keeps a ref on `owner` for as long as the
    /// route is registered, so the trampoline can hand the handler a ref of its own.
    pub fn method_ref<U: AnyRefCounted + 'static, H>(
        &mut self,
        method_: Method,
        pattern: &[u8],
        _handler: H,
        owner: &RefPtr<U>,
    ) where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        self.method(
            method_,
            pattern,
            Self::route_ref_thunk::<U, H>,
            owner.as_ptr().cast(),
        );
    }

    /// [`any`](Self::any) counterpart of [`method_ref`](Self::method_ref).
    pub fn any_ref<U: AnyRefCounted + 'static, H>(
        &mut self,
        pattern: &[u8],
        _handler: H,
        owner: &RefPtr<U>,
    ) where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        self.any(
            pattern,
            Self::route_ref_thunk::<U, H>,
            owner.as_ptr().cast(),
        );
    }

    extern "C" fn route_ref_thunk<U: AnyRefCounted + 'static, H>(
        resp: *mut uws_res,
        req: *mut Request,
        user_data: *mut c_void,
    ) where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        let resp = Response::<SSL>::res_to_any(resp);
        // SAFETY: `user_data` is the pointer registered with this thunk; the registrant holds a ref on it while the route is registered.
        let owner = unsafe { RefPtr::init_ref(user_data.cast::<U>()) };
        thunk::zst::<H>()(owner, AnyRequest::H1(req), resp)
    }

    /// Only for `node:http`.
    pub fn on_client_error(&mut self, handler: OnClientError, user_data: *mut c_void) {
        (self.context().on_client_error).set(Some((handler, user_data)));
    }

    pub fn listen(
        &mut self,
        host: Option<&ZStr>,
        port: u16,
        options: c_int,
    ) -> Result<OwnedListenSocket, ListenError> {
        let target = ListenTarget::Host(host.filter(|host| !host.is_empty()), port.into());
        // The client speaks first.
        self.listen_at(target, options | LIBUS_LISTEN_DEFER_ACCEPT)
    }

    pub fn listen_on_unix_socket(
        &mut self,
        path: &ZStr,
        options: c_int,
    ) -> Result<OwnedListenSocket, ListenError> {
        self.listen_at(ListenTarget::Unix(path.as_bytes()), options)
    }

    /// Listens on a descriptor the caller already bound. On failure the caller keeps `fd`.
    pub fn listen_fd(
        &mut self,
        fd: LIBUS_SOCKET_DESCRIPTOR,
        options: c_int,
    ) -> Result<OwnedListenSocket, ListenError> {
        // Node's default.
        let target = ListenTarget::Fd { fd, backlog: 511 };
        self.listen_at(target, options | LIBUS_LISTEN_DEFER_ACCEPT)
    }

    fn listen_at(
        &self,
        target: ListenTarget<'_>,
        options: c_int,
    ) -> Result<OwnedListenSocket, ListenError> {
        let context = self.context();
        let group = context.group.initialized().expect("by `OwnedApp::new`");
        let (kind, ssl_ctx) = (Self::SOCKET_KIND, context.ssl_ctx.as_deref());
        let (mut error, mut dns_error) = (0, 0);
        // SAFETY: the kind leads to the vtable from `init_group`, whose open event writes the ext.
        let listener = unsafe {
            group.listen_with_ext::<Connection>(
                kind,
                ssl_ctx,
                target,
                options,
                &mut error,
                &mut dns_error,
            )
        };
        let listener = listener.ok_or(ListenError { error, dns_error })?;
        if SSL {
            for name in &*context.server_names.borrow() {
                match name.has_own_client_auth {
                    true => listener.add_server_name_with_client_auth(&name.pattern, &name.ssl_ctx),
                    false => listener.add_server_name(&name.pattern, &name.ssl_ctx),
                }
            }
            if let Some(http2) = context.http2.get() {
                match http2.allows_http1 {
                    true => listener.set_alpn(b"\x02h2\x08http/1.1", false),
                    false => listener.set_alpn(b"\x02h2", true),
                }
            }
        }
        Ok(listener)
    }

    /// With `own_client_auth`, a connection that names `hostname_pattern` adds `ctx`'s verify mode to the app's.
    pub fn add_server_name(
        &mut self,
        hostname_pattern: &CStr,
        ctx: &OwnedSslCtx,
        own_client_auth: bool,
    ) {
        let context = self.context();
        debug_assert!(SSL && context.group.is_empty());
        context.server_names.borrow_mut().push(ServerName {
            pattern: ZBox::from_bytes(hostname_pattern.to_bytes()),
            ssl_ctx: ctx.clone(),
            has_own_client_auth: own_client_auth,
        });
    }

    pub fn on_connection_change(&mut self, handler: OnConnectionChange, user_data: *mut c_void) {
        (self.context().on_connection_change).set(Some((handler, user_data)));
    }

    /// Only for `node:http`. With TLS, before the handshake.
    pub fn on_accept(&mut self, handler: OnAccept, user_data: *mut c_void) {
        self.context().on_accept.set(Some((handler, user_data)));
    }

    /// Calls with the same `context_key` share one context. It keeps the first call's `T` and
    /// the last call's settings. The key is only compared, never dereferenced.
    #[inline(never)]
    pub fn ws<Server: WebSocketUpgradeServer<SSL>, T: WebSocketHandler>(
        &mut self,
        pattern: &[u8],
        ctx: *mut c_void,
        id: usize,
        behavior: WebSocketBehavior,
        context_key: *const c_void,
    ) {
        let context = self.web_sockets().context::<T>(context_key, behavior);
        let route = UpgradeRoute::new::<Server, SSL>(ctx, context, id);
        (self.routes().upgrades.borrow_mut()).add(Some(Method::GET), pattern, route);
    }
}

/// `us_socket_group_listen`'s two out-params after it returned null.
#[derive(Clone, Copy, Default)]
pub struct ListenError {
    pub error: c_int,
    pub dns_error: c_int,
}

unsafe extern "C" {
    pub(crate) safe static BUN_DEFAULT_MAX_HTTP_HEADER_SIZE: AtomicUsize;
}
