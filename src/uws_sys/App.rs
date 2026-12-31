use core::ffi::{c_int, c_void};
use core::marker::PhantomData;
use core::pin::Pin;
use core::ptr::{self, NonNull};

use bun_boringssl_sys::OwnedSslCtx;
use bun_core::CStrRef;
use bun_http_types::Method::Method;

use crate::response::Response;
use crate::router::sealed::{Clear, Sealed};
use crate::router::{RouteKind, Router, Routes};
use crate::web_socket::{WebSocketHandler, WebSockets, prepare_upgrade};
use crate::{
    LIBUS_SOCKET_DESCRIPTOR, OwnedListenSocket, Request, SocketGroup, SslCtx, UsIoVec,
    WebSocketBehavior, WebSocketUpgradeContext, h2, thunk, us_socket_t,
};

// This file provides Rust bindings for the uWebSockets App class.
// It wraps the C API exposed in libuwsockets.cpp which provides a C interface
// to the C++ uWebSockets library defined in App.h.
//
// The architecture is:
// 1. App.h - C++ uWebSockets library with TemplatedApp<SSL> class
//    - Defines the main TemplatedApp<bool SSL> template class
//    - Provides HTTP server functionality with SSL/non-SSL variants
//    - Implements routing methods (get, post, put, delete, etc.)
//    - Handles server name (SNI) support for SSL contexts
//    - Provides listen() methods for binding to ports/unix sockets
//
// 2. libuwsockets.cpp - C wrapper functions that call the C++ methods
//    - Exposes C functions like uws_create_app(), uws_app_route(), etc.
//    - Handles SSL/non-SSL branching with if(ssl) checks
//    - Converts between C types (char*, size_t) and C++ types (string_view)
//    - Manages memory and object lifetime for C callers
//    - Provides callback wrappers that convert C function pointers to C++ lambdas
//
// 3. App.rs - Rust bindings that call the C wrapper functions
//    - App<const SSL: bool> generic struct parameterized by SSL boolean
//    - Methods like close() call corresponding C functions
//    - Type-safe wrappers around raw C pointers and function calls
//    - Converts Rust slices to C pointer/length pairs
//    - Provides compile-time SSL flag selection via SSL as i32
//
// This layered approach allows Rust code to use high-performance uWebSockets
// functionality while maintaining memory safety and Rust's type system benefits.
// The C layer handles the impedance mismatch between Rust and C++, while the
// Rust layer provides idiomatic APIs for Rust developers.

/// Owns a `uWS::TemplatedApp<SSL>`.
pub struct App<const SSL: bool> {
    raw: NonNull<uws_app_s>,
    web_sockets: Pin<Box<WebSockets>>,
    http2: Option<h2::OwnedApp>,
}

/// An `App` that cannot listen yet.
pub struct AppBuilder<const SSL: bool>(App<SSL>);

/// Layout-compatible with `uws_any_app_t` in _libusockets.h: the `SSL` flag and the pointer to the app.
#[repr(C)]
struct AnyApp<'a>(bool, NonNull<uws_app_s>, PhantomData<&'a ()>);

/// An `AnyApp` that is only constructed from a `Router`.
#[repr(transparent)]
struct AnyRouter<'r>(AnyApp<'r>);

impl<const SSL: bool> Drop for App<SSL> {
    fn drop(&mut self) {
        self.http2.take();
        // SAFETY: created in `AppBuilder::new` with the same flag, destroyed once.
        unsafe { c::uws_app_destroy(Self::SSL_FLAG, self.raw.as_ptr()) }
    }
}

impl<const SSL: bool> AppBuilder<SSL> {
    /// `ctx` is what every accepted socket starts from, verify mode included. `Some` exactly when `SSL`.
    pub fn new(ctx: Option<&SslCtx>) -> Self {
        assert!(SSL == ctx.is_some());
        let web_sockets = WebSockets::new();
        // SAFETY: `web_sockets` is dropped after `App::drop` has destroyed the C++ app.
        let app = unsafe { c::uws_create_app(ctx, (&raw const *web_sockets).cast()) };
        Self(App {
            raw: NonNull::new(app).expect("`new` does not return null"),
            web_sockets,
            http2: None,
        })
    }

    /// The returned app serves connections that negotiate "h2" via ALPN or start with the cleartext HTTP/2 preface.
    pub fn attach_http2(
        &mut self,
        allow_http1: bool,
        idle_timeout_s: u32,
        max_request_body_size: u64,
    ) -> Option<&h2::App> {
        // SAFETY: `raw` is a live `TemplatedApp<SSL>` that has no socket yet and outlives the HTTP/2 app.
        self.0.http2 = unsafe {
            c::uws_h2_create_app(
                App::<SSL>::SSL_FLAG,
                self.0.raw.as_ptr(),
                allow_http1,
                idle_timeout_s,
                max_request_body_size,
            )
        };
        self.0.http2()
    }

    pub fn build(self) -> App<SSL> {
        self.0
    }
}

impl<const SSL: bool> App<SSL> {
    const SSL_FLAG: i32 = SSL as i32;

    pub fn as_ptr(&self) -> *mut c_void {
        self.raw.as_ptr().cast()
    }

    fn as_any(&self) -> AnyApp<'_> {
        AnyApp(SSL, self.raw, PhantomData)
    }

    pub fn close(&self) {
        c::uws_app_close(&self.as_any(), 0)
    }

    /// [`close`](Self::close) for a thread that ends: see `thread_ends` in libusockets.h.
    pub fn close_as_thread_ends(&self) {
        c::uws_app_close(&self.as_any(), 1)
    }

    pub fn for_each_socket_group(&self, f: &mut dyn FnMut(&SocketGroup)) {
        for of_http2 in [false, true] {
            if let Some(group) = c::uws_app_socket_group(&self.as_any(), of_http2) {
                f(group);
            }
        }
        self.web_sockets.for_each_socket_group(f);
    }

    pub fn web_sockets(&self) -> &WebSockets {
        &self.web_sockets
    }

    pub fn http2(&self) -> Option<&h2::App> {
        self.http2.as_deref()
    }

    /// Close every HTTP connection that is idle (no request being received, no
    /// response in flight). With `close_when_idle`, connections that are busy
    /// right now are additionally marked to close as soon as their in-flight
    /// work completes. Never touches WebSockets or the listen socket.
    /// Returns the number of connections closed.
    pub fn close_idle_connections(&self, close_when_idle: bool) -> usize {
        c::uws_app_close_idle(&self.as_any(), i32::from(close_when_idle))
    }

    pub fn set_flags(&self, lenient_http_flags: u8, http_allow_half_open: bool) {
        c::uws_app_set_flags(&self.as_any(), lenient_http_flags, http_allow_half_open)
    }

    /// Seconds a connection may stay silent before uWS closes it, 0 for never. `Response::timeout` overrides it for one request.
    pub fn set_idle_timeout(&self, seconds: u8) {
        c::uws_app_set_idle_timeout(&self.as_any(), seconds)
    }

    pub fn set_max_http_header_size(&self, max_header_size: u64) {
        c::uws_app_set_max_http_header_size(&self.as_any(), max_header_size)
    }

    pub fn set_max_request_body_size(&self, max_request_body_size: u64) {
        c::uws_app_set_max_request_body_size(&self.as_any(), max_request_body_size)
    }

    pub fn set_max_headers_count(&self, max_headers_count: u32) {
        c::uws_app_set_max_headers_count(&self.as_any(), max_headers_count)
    }

    pub fn set_using_custom_expect_handler(&self, value: bool) {
        c::NodeHTTP_setUsingCustomExpectHandler(&self.as_any(), value)
    }

    /// With `own_client_auth`, a connection that names `hostname_pattern` adds `ctx`'s verify mode to the app's.
    pub fn add_server_name(
        &self,
        hostname_pattern: &core::ffi::CStr,
        ctx: &OwnedSslCtx,
        own_client_auth: bool,
    ) {
        debug_assert!(SSL);
        c::uws_add_server_name(
            &self.as_any(),
            hostname_pattern.into(),
            ctx,
            own_client_auth,
        )
    }

    /// SAFETY: the app has no open socket when it is dropped. The returned socket is neither used nor dropped
    /// after the tick in which it is closed. On success it owns an `Address::Fd` descriptor.
    pub unsafe fn listen(
        &self,
        address: Address<'_>,
        options: i32,
    ) -> Result<OwnedListenSocket, ListenError> {
        // SAFETY: guaranteed by the caller.
        unsafe { self.as_any().listen(address, options) }
    }

    /// Register a connection filter: `handler` is invoked with the raw
    /// `us_socket_t*` and `1` when an HTTP connection is opened (for TLS, when
    /// its handshake completes) and `-1` when it closes.
    /// SAFETY: `data` outlives the app, the app is not dropped while `handler` is running, and no filter adds a
    /// filter to its own app.
    pub unsafe fn filter<U, H>(&self, data: &U, _handler: H)
    where
        H: Fn(&U, *mut us_socket_t, i32) + Copy + 'static,
    {
        extern "C" fn cb<U, H>(socket: *mut us_socket_t, opened: i32, data: *mut c_void)
        where
            H: Fn(&U, *mut us_socket_t, i32) + Copy + 'static,
        {
            // SAFETY: `data` is live by the contract of `filter`.
            thunk::zst::<H>()(unsafe { &*data.cast() }, socket, opened)
        }
        let data = ptr::from_ref(data).cast_mut().cast();
        // SAFETY: guaranteed by the caller.
        unsafe { c::uws_filter(&self.as_any(), cb::<U, H>, data) }
    }
}

impl AnyApp<'_> {
    /// SAFETY: as [`App::listen`].
    unsafe fn listen(
        &self,
        address: Address<'_>,
        options: i32,
    ) -> Result<OwnedListenSocket, ListenError> {
        let mut failure = ListenError::default();
        let ListenError { error, dns_error } = &mut failure;
        // SAFETY: guaranteed by the caller.
        let socket = unsafe {
            match address {
                Address::Tcp { port, host } => {
                    c::uws_app_listen_with_config(self, host, port, options, error, dns_error)
                }
                Address::Unix(path) => {
                    c::uws_app_listen_domain_with_options(self, &UsIoVec::new(path), options, error)
                }
                Address::Fd(fd) => c::uws_app_listen_fd(self, fd, options, error),
            }
        };
        socket.ok_or(failure)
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

impl<const SSL: bool> Clear for Router<'_, App<SSL>> {
    fn clear(self) {
        c::uws_app_clear_routes(&self.as_any())
    }
}

impl<const SSL: bool> Sealed for Router<'_, App<SSL>> {}
impl<'r, const SSL: bool> Routes<'r> for Router<'r, App<SSL>> {
    type Request = Request;
    type Response<'a> = &'a Response<SSL>;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, &Response<SSL>) + Copy + 'static,
    {
        extern "C" fn cb<U, H, const SSL: bool>(res: &us_socket_t, req: &Request, data: *mut c_void)
        where
            H: Fn(*mut U, &Request, &Response<SSL>) + Copy + 'static,
        {
            // SAFETY: `cb` is only registered on an `App<SSL>`, so `res` is a `Response<SSL>`.
            let res = unsafe { &*ptr::from_ref(res).cast() };
            thunk::zst::<H>()(data.cast(), req, res)
        }
        self.method(method, pattern, cb::<U, H, SSL>, data.cast())
    }
}

impl<'r, const SSL: bool> Router<'r, App<SSL>> {
    fn as_any(self) -> AnyRouter<'r> {
        AnyRouter(self.0.as_any())
    }

    // The C++ side is always_inline, so without this every caller gets its own copy of the route registration.
    #[inline(never)]
    fn method(
        self,
        method: Option<Method>,
        pattern: &[u8],
        handler: c::uws_method_handler,
        user_data: *mut c_void,
    ) {
        if let Some(kind) = RouteKind::from_method(method) {
            let pattern = UsIoVec::new(pattern);
            c::uws_app_route(&self.as_any(), kind, &pattern, handler, user_data)
        }
    }

    pub fn on_client_error<U, H>(self, data: &'r U, _handler: H)
    where
        H: Fn(&U, &us_socket_t, u8, &[u8]) + Copy + 'static,
    {
        extern "C" fn cb<U, H>(
            data: *mut c_void,
            socket: &us_socket_t,
            error_code: u8,
            raw_packet: &UsIoVec<'_>,
        ) where
            H: Fn(&U, &us_socket_t, u8, &[u8]) + Copy + 'static,
        {
            // SAFETY: `data` is live by clause 1 of the contract of `with_router`.
            let data = unsafe { &*data.cast() };
            thunk::zst::<H>()(data, socket, error_code, raw_packet.as_slice())
        }
        let data = ptr::from_ref(data).cast_mut().cast();
        c::uws_app_set_on_clienterror(&self.as_any(), cb::<U, H>, data)
    }

    /// Calls with the same `context_key` share one context. It keeps the first call's `T` and
    /// the last call's settings. The key is only compared, never dereferenced.
    pub fn for_web_sockets<T: WebSocketHandler>(
        self,
        behavior: WebSocketBehavior,
        context_key: *const c_void,
    ) -> WebSocketRouter<'r, SSL> {
        let context = self.0.web_sockets.context::<T>(context_key, behavior);
        WebSocketRouter {
            router: self,
            context: context.as_const_ptr().cast(),
        }
    }

    // HTTP response object for handling HTTP responses.
    //
    // This wraps the uWS HttpResponse template class from HttpResponse.h, providing
    // methods for writing response data, setting headers, handling timeouts, and
    // managing the response lifecycle. The response object supports both regular
    // HTTP responses and chunked transfer encoding, and can handle large data
    // writes by automatically splitting them into appropriately sized chunks.
    //
    // Key features:
    // - Write response data with automatic chunking for large payloads
    // - Set HTTP status codes and headers
    // - Handle response timeouts and aborted requests
    // - Support for WebSocket upgrades
    // - Cork/uncork functionality for efficient batched writes
    // - Automatic handling of Connection: close semantics
    //
    // Rust inherent associated types are unstable; callers name
    // `crate::response::Response<{SSL as i32}>` / `crate::web_socket::WebSocket<{SSL as i32}>`
    // directly.
}

pub type WebSocketUpgrade<'a, const SSL: bool> = (&'a Response<SSL>, &'a WebSocketUpgradeContext);

/// Routes WebSocket handshakes. Each is a GET, so `method` is ignored.
#[derive(Clone, Copy)]
pub struct WebSocketRouter<'r, const SSL: bool> {
    router: Router<'r, App<SSL>>,
    context: *const c_void,
}

impl<const SSL: bool> Sealed for WebSocketRouter<'_, SSL> {}
impl<'r, const SSL: bool> Routes<'r> for WebSocketRouter<'r, SSL> {
    type Request = Request;
    type Response<'a> = WebSocketUpgrade<'a, SSL>;

    fn route_raw<U, H>(self, _method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, WebSocketUpgrade<'_, SSL>) + Copy + 'static,
    {
        extern "C" fn cb<U, H, const SSL: bool>(
            data: *mut c_void,
            res: &us_socket_t,
            req: &Request,
            context: *const c_void,
        ) where
            H: Fn(*mut U, &Request, WebSocketUpgrade<'_, SSL>) + Copy + 'static,
        {
            if prepare_upgrade(req) {
                // SAFETY: `context` comes from `for_web_sockets`, and lives as long as the app.
                let context = unsafe { &*context.cast() };
                // SAFETY: `cb` is only registered on an `App<SSL>`, so `res` is a `Response<SSL>`.
                let res = unsafe { &*ptr::from_ref(res).cast() };
                thunk::zst::<H>()(data.cast(), req, (res, context))
            }
        }
        self.ws(pattern, cb::<U, H, SSL>, data.cast())
    }
}

impl<const SSL: bool> WebSocketRouter<'_, SSL> {
    #[inline(never)]
    fn ws(self, pattern: &[u8], handler: c::uws_websocket_upgrade_handler, user_data: *mut c_void) {
        let (app, pattern) = (self.router.as_any(), UsIoVec::new(pattern));
        c::uws_app_ws(&app, &pattern, handler, user_data, self.context)
    }
}

/// The two out-params of a listen or a UDP bind that returned null. See `us_socket_group_listen`.
#[derive(Clone, Copy, Default)]
pub struct ListenError {
    pub error: c_int,
    pub dns_error: c_int,
}

bun_opaque::opaque_handle! { struct uws_app_s; }
type uws_app_t = uws_app_s;

#[allow(non_camel_case_types)]
mod c {
    use super::*;

    pub(super) type uws_method_handler = extern "C" fn(&us_socket_t, &Request, *mut c_void);
    pub(super) type uws_websocket_upgrade_handler =
        extern "C" fn(*mut c_void, &us_socket_t, &Request, *const c_void);
    pub(super) type uws_filter_handler = extern "C" fn(*mut us_socket_t, i32, *mut c_void);

    unsafe extern "C" {
        pub(super) safe fn uws_app_close(app: &AnyApp<'_>, thread_ends: i32);
        pub(super) safe fn uws_app_socket_group<'a>(
            app: &AnyApp<'a>,
            of_http2: bool,
        ) -> Option<&'a SocketGroup>;
        pub(super) safe fn uws_app_close_idle(app: &AnyApp<'_>, close_when_idle: i32) -> usize;
        pub(super) safe fn uws_app_set_on_clienterror(
            app: &AnyRouter<'_>,
            handler: extern "C" fn(*mut c_void, &us_socket_t, u8, &UsIoVec<'_>),
            user_data: *mut c_void,
        );
        pub(super) fn uws_create_app(
            ssl_ctx: Option<&SslCtx>,
            web_sockets: *const c_void,
        ) -> *mut uws_app_t;
        pub(super) fn uws_app_destroy(ssl: i32, app: *mut uws_app_t);
        pub(super) fn uws_h2_create_app(
            ssl: i32,
            parent: *mut uws_app_t,
            allow_http1: bool,
            idle_timeout_s: u32,
            max_request_body_size: u64,
        ) -> Option<h2::OwnedApp>;
        pub(super) safe fn uws_app_set_flags(
            app: &AnyApp<'_>,
            lenient_http_flags: u8,
            http_allow_half_open: bool,
        );
        pub(super) safe fn uws_app_set_idle_timeout(app: &AnyApp<'_>, seconds: u8);
        pub(super) safe fn uws_app_set_max_http_header_size(app: &AnyApp<'_>, max_header_size: u64);
        pub(super) safe fn uws_app_set_max_request_body_size(
            app: &AnyApp<'_>,
            max_request_body_size: u64,
        );
        pub(super) safe fn uws_app_set_max_headers_count(app: &AnyApp<'_>, max_headers_count: u32);
        pub(super) safe fn NodeHTTP_setUsingCustomExpectHandler(app: &AnyApp<'_>, value: bool);
        pub(super) safe fn uws_app_route(
            app: &AnyRouter<'_>,
            kind: RouteKind,
            pattern: &UsIoVec<'_>,
            handler: uws_method_handler,
            user_data: *mut c_void,
        );
        pub(super) fn uws_app_listen_with_config(
            app: &AnyApp<'_>,
            host: Option<CStrRef<'_>>,
            port: u16,
            options: i32,
            error: &mut c_int,
            dns_error: &mut c_int,
        ) -> Option<OwnedListenSocket>;
        pub(super) safe fn uws_app_ws(
            app: &AnyRouter<'_>,
            pattern: &UsIoVec<'_>,
            handler: uws_websocket_upgrade_handler,
            user_data: *mut c_void,
            context: *const c_void,
        );
        pub(super) safe fn uws_add_server_name(
            app: &AnyApp<'_>,
            hostname_pattern: CStrRef<'_>,
            ssl_ctx: &SslCtx,
            own_client_auth: bool,
        );
        pub(super) fn uws_filter(
            app: &AnyApp<'_>,
            handler: uws_filter_handler,
            user_data: *mut c_void,
        );

        pub(super) fn uws_app_listen_domain_with_options(
            app: &AnyApp<'_>,
            domain: &UsIoVec<'_>,
            flags: i32,
            error: &mut c_int,
        ) -> Option<OwnedListenSocket>;

        pub(super) fn uws_app_listen_fd(
            app: &AnyApp<'_>,
            fd: LIBUS_SOCKET_DESCRIPTOR,
            options: c_int,
            error: &mut c_int,
        ) -> Option<OwnedListenSocket>;

        pub(super) safe fn uws_app_clear_routes(app: &AnyRouter<'_>);
    }
}
