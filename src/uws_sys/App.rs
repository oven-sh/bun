use core::cell::{Cell, OnceCell, RefCell};
use core::ffi::{CStr, c_int, c_void};
use core::ptr;
use core::sync::atomic::AtomicUsize;
use std::rc::Rc;

use bun_boringssl_sys::OwnedSslCtx;
use bun_core::{CStrRef, ZBox, ZStr};
use bun_http_types::Method::Method;
use bun_http1::request::RequestOptions;
use bun_ptr::BackRef;

use crate::http1::events::{NODE_TCP, NODE_TLS, TCP, TLS};
use crate::http1::{self, Connection};
use crate::request::Handler;
use crate::response::Response;
use crate::router::sealed::Sealed;
use crate::router::{Router, Routes};
use crate::socket_group::VTable;
use crate::thunk::{self, OpaqueHandle as _};
use crate::web_socket::{UpgradeRoute, WebSocketHandler, WebSockets};
use crate::{
    CloseCode, LIBUS_LISTEN_DEFER_ACCEPT, LIBUS_SOCKET_DESCRIPTOR, ListenTarget, Loop,
    OwnedListenSocket, Request, SocketGroup, SocketKind, WebSocketBehavior,
    WebSocketUpgradeContext, h2, us_socket_t, uws_res,
};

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
    pub(crate) routes: http1::Routes,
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
        // SAFETY: it outlives its sockets and their events by the contracts of `App::listen` and `with_router`.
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
    }

    fn close_idle_connections(&self, close_when_idle: bool) -> usize {
        let mut closed = 0;
        for res in self.open_connections() {
            // A program that exits once `stop()` resolves would reset what the kernel has not delivered.
            if res.close_if_idle(close_when_idle) {
                closed += 1;
            } else if close_when_idle {
                res.close_when_idle();
            }
        }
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

/// Owns the HTTP/1 connections, the WebSockets and the HTTP/2 app of a server.
pub struct App<const SSL: bool> {
    /// It has to go before `context`.
    http2: Option<h2::OwnedApp>,
    context: Rc<Context>,
}

/// An `App` that cannot listen yet.
pub struct AppBuilder<const SSL: bool>(App<SSL>);

impl<const SSL: bool> AppBuilder<SSL> {
    /// `ctx` is what every accepted socket starts from, verify mode included. `Some` exactly when `SSL`.
    #[inline(never)] // test/leaksan.supp matches this frame by its full name, which an inlined one lacks.
    pub fn new(ctx: Option<&OwnedSslCtx>) -> Self {
        assert!(SSL == ctx.is_some());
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
            routes: http1::Routes::default(),
            http2: OnceCell::new(),
            on_connection_change: Cell::new(None),
            on_accept: Cell::new(None),
            on_client_error: Cell::new(None),
            web_sockets: WebSockets::default(),
            ssl_ctx: ctx.cloned(),
            server_names: RefCell::default(),
        });
        context.init_group(if SSL { &TLS } else { &TCP });
        Self(App {
            http2: None,
            context,
        })
    }

    /// The returned app serves connections that negotiate "h2" via ALPN or start with the cleartext HTTP/2 preface.
    pub fn attach_http2(
        &mut self,
        allow_http1: bool,
        idle_timeout_s: u8,
        max_request_body_size: u64,
    ) -> &h2::App {
        let App { http2, context } = &mut self.0;
        http2.get_or_insert_with(|| {
            h2::OwnedApp::new(context, allow_http1, idle_timeout_s, max_request_body_size)
        })
    }

    pub fn build(self) -> App<SSL> {
        self.0
    }
}

impl<const SSL: bool> App<SSL> {
    const SOCKET_KIND: SocketKind = match SSL {
        true => SocketKind::UwsHttpTls,
        false => SocketKind::UwsHttp,
    };

    /// All but the listeners.
    pub fn close(&self) {
        self.context.close(false);
    }

    /// [`close`](Self::close) for a thread that ends: see `thread_ends` in libusockets.h.
    pub fn close_as_thread_ends(&self) {
        self.context.close(true);
    }

    pub fn web_sockets(&self) -> &WebSockets {
        &self.context.web_sockets
    }

    pub fn http2(&self) -> Option<&h2::App> {
        self.http2.as_deref()
    }

    pub fn enable_node_http(&self) {
        assert!(self.http2.is_none());
        (self.context).init_group(if SSL { &NODE_TLS } else { &NODE_TCP });
        (self.context).update_request_options(|options| options.requires_host = false);
    }

    pub fn set_using_custom_expect_handler(&self, value: bool) {
        self.context.answers_expect.set(!value);
    }

    /// Close every HTTP connection that is idle (no request being received, no
    /// response in flight). With `close_when_idle`, connections that are busy
    /// right now are additionally marked to close as soon as their in-flight
    /// work completes. Never touches WebSockets or the listen socket.
    /// Returns the number of connections closed.
    pub fn close_idle_connections(&self, close_when_idle: bool) -> usize {
        self.context.close_idle_connections(close_when_idle)
    }

    pub fn set_flags(&self, lenient_http_flags: u8, http_allow_half_open: bool) {
        self.context.update_request_options(|options| {
            options.has_lenient_values = lenient_http_flags & 1 != 0;
            options.has_lenient_transfer_encoding = lenient_http_flags & 2 != 0;
        });
        self.context.allows_half_open.set(http_allow_half_open);
    }

    /// Seconds a connection may stay silent before it is closed, 0 for never. `Response::timeout` overrides it for one request.
    pub fn set_idle_timeout(&self, seconds: u8) {
        self.context.idle_timeout.set(seconds);
    }

    pub fn set_max_request_body_size(&self, max_request_body_size: u64) {
        (self.context.max_request_body_size).set(max_request_body_size);
    }

    pub fn set_max_http_header_size(&self, max_header_size: u64) {
        (self.context).update_request_options(|options| options.max_header_size = max_header_size)
    }

    pub fn set_max_headers_count(&self, max_headers_count: u32) {
        (self.context)
            .update_request_options(|options| options.max_headers_count = max_headers_count)
    }

    pub fn clear_routes(&self) {
        self.context.routes.requests.clear();
        self.context.routes.upgrades.take();
    }

    /// SAFETY: the app is dropped after the returned socket is closed, with no open socket, outside of a tick or at
    /// exit. The returned socket is neither used nor dropped after the tick in which it is closed. On success it owns
    /// an `Address::Fd` descriptor.
    pub unsafe fn listen(
        &self,
        address: Address<'_>,
        options: c_int,
    ) -> Result<OwnedListenSocket, ListenError> {
        let (target, options) = match address {
            Address::Tcp { port, host } => {
                let host = host.map(|host| ZStr::from_cstr(host.to_cstr()));
                let target = ListenTarget::Host(host.filter(|host| !host.is_empty()), port.into());
                // The client speaks first.
                (target, options | LIBUS_LISTEN_DEFER_ACCEPT)
            }
            Address::Unix(path) => (ListenTarget::Unix(path), options),
            Address::Fd(fd) => {
                // Node's default.
                let target = ListenTarget::Fd { fd, backlog: 511 };
                (target, options | LIBUS_LISTEN_DEFER_ACCEPT)
            }
        };
        let context = &*self.context;
        let group = context.group.initialized().expect("by `AppBuilder::new`");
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
        &self,
        hostname_pattern: &CStr,
        ctx: &OwnedSslCtx,
        own_client_auth: bool,
    ) {
        let context = &*self.context;
        debug_assert!(SSL && context.group.is_empty());
        context.server_names.borrow_mut().push(ServerName {
            pattern: ZBox::from_bytes(hostname_pattern.to_bytes()),
            ssl_ctx: ctx.clone(),
            has_own_client_auth: own_client_auth,
        });
    }

    /// SAFETY: `data` outlives the app, and the app is not dropped while `handler` is running.
    pub unsafe fn on_connection_change<U, H>(&self, data: &U, _handler: H)
    where
        H: Fn(&U, ConnectionChange) + Copy + 'static,
    {
        let handler: OnConnectionChange = |data, change| {
            // SAFETY: `data` is live by the contract of `on_connection_change`.
            thunk::zst::<H>()(unsafe { &*data.cast() }, change)
        };
        let data = ptr::from_ref(data).cast_mut().cast();
        (self.context.on_connection_change).set(Some((handler, data)));
    }

    /// Only for `node:http`. With TLS, before the handshake.
    /// SAFETY: as [`on_connection_change`](Self::on_connection_change).
    pub unsafe fn on_accept<U, H>(&self, data: &U, _handler: H)
    where
        H: Fn(&U, &us_socket_t) + Copy + 'static,
    {
        let handler: OnAccept = |data, socket| {
            // SAFETY: `data` is live by the contract of `on_accept`.
            thunk::zst::<H>()(unsafe { &*data.cast() }, socket)
        };
        let data = ptr::from_ref(data).cast_mut().cast();
        self.context.on_accept.set(Some((handler, data)));
    }
}

#[derive(Clone, Copy)]
pub enum Address<'a> {
    Tcp {
        port: u16,
        host: Option<CStrRef<'a>>,
    },
    Unix(&'a [u8]),
    /// A descriptor the caller already bound. On failure the caller keeps it.
    Fd(LIBUS_SOCKET_DESCRIPTOR),
}

impl<const SSL: bool> Sealed for Router<'_, App<SSL>> {}
impl<'r, const SSL: bool> Routes<'r> for Router<'r, App<SSL>> {
    type Request = Request;
    type Response<'a> = &'a mut Response<SSL>;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, &mut Response<SSL>) + Copy + 'static,
    {
        let handler: Handler<uws_res, Request> = |res, req, data| {
            let res = Response::as_handle(res.as_mut_ptr().cast());
            thunk::zst::<H>()(data.cast(), req, res)
        };
        (self.0.context.routes.requests).add(method, pattern, handler, data.cast())
    }
}

impl<'r, const SSL: bool> Router<'r, App<SSL>> {
    /// Only for `node:http`.
    pub fn on_client_error<U, H>(self, data: &'r U, _handler: H)
    where
        H: Fn(&U, &us_socket_t, u8, &[u8]) + Copy + 'static,
    {
        let handler: OnClientError = |data, socket, error_code, raw_packet| {
            // SAFETY: `data` is live by clause 1 of the contract of `with_router`.
            thunk::zst::<H>()(unsafe { &*data.cast() }, socket, error_code, raw_packet)
        };
        let data = ptr::from_ref(data).cast_mut().cast();
        self.0.context.on_client_error.set(Some((handler, data)));
    }

    /// Calls with the same `context_key` share one context. It keeps the first call's `T` and
    /// the last call's settings. The key is only compared, never dereferenced.
    pub fn for_web_sockets<T: WebSocketHandler>(
        self,
        behavior: WebSocketBehavior,
        context_key: *const c_void,
    ) -> WebSocketRouter<'r, SSL> {
        WebSocketRouter {
            router: self,
            context: self.0.web_sockets().context::<T>(context_key, behavior),
        }
    }
}

pub type WebSocketUpgrade<'a, const SSL: bool> =
    (&'a mut Response<SSL>, &'a WebSocketUpgradeContext);

/// Routes WebSocket handshakes. Each is a GET, so `method` is ignored.
#[derive(Clone, Copy)]
pub struct WebSocketRouter<'r, const SSL: bool> {
    router: Router<'r, App<SSL>>,
    context: BackRef<WebSocketUpgradeContext>,
}

impl<const SSL: bool> Sealed for WebSocketRouter<'_, SSL> {}
impl<'r, const SSL: bool> Routes<'r> for WebSocketRouter<'r, SSL> {
    type Request = Request;
    type Response<'a> = WebSocketUpgrade<'a, SSL>;

    fn route_raw<U, H>(self, _method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, WebSocketUpgrade<'_, SSL>) + Copy + 'static,
    {
        let route = UpgradeRoute {
            handler: |res, req, context, data| {
                let res = Response::as_handle(res.as_mut_ptr().cast());
                thunk::zst::<H>()(data.cast(), req, (res, context))
            },
            context: self.context,
            user_data: data.cast(),
        };
        self.router.0.context.routes.add_upgrade(pattern, route);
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
