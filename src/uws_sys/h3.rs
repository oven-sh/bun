//! HTTP/3 bindings. Method names mirror NewApp/NewResponse 1:1 so callers
//! (including the AnyResponse dispatch arms) see the same surface regardless
//! of transport.

use core::cell::{Cell, OnceCell};
use core::ffi::{c_int, c_uint, c_void};
use core::ptr::{self, NonNull};
use std::rc::Rc;

use bun_core::CStrRef;
use bun_http_types::Method::Method;
use bun_http_types::router::Parameters;
use bun_http1::byte_sets::NOT_QUESTION_MARK;
use bun_http2::server::is_valid_trailer;

use crate::http1::Out;
use crate::quic::Header;
use crate::request::{self, Handle, Handler, Routed};
use crate::response::{
    CorkCallback, CorkContext, OnDataCallback, State, WriteResult, on_aborted_or_timeout_thunk,
    on_data_thunk, on_writable_thunk,
};
use crate::router::sealed::Sealed;
use crate::router::{Router, Routes};
use crate::socket_context::BunSocketContextOptions;
use crate::thunk::{self, OpaqueHandle as _};
use crate::{AnyResponse, SocketAddress};

// ──────────────────────────────────────────────────────────────────────────
// ListenSocket
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! {
    /// Lives as long as its app, even after it is closed.
    pub struct ListenSocket;
}

impl ListenSocket {
    pub fn get_local_port(&self) -> Option<u16> {
        u16::try_from(c::uws_h3_listen_socket_port(self)).ok()
    }
    pub fn get_local_address<'a>(&self, buf: &'a mut [u8; 16]) -> Option<&'a [u8]> {
        let n = c::uws_h3_listen_socket_local_address(self, buf);
        if n <= 0 {
            return None;
        }
        Some(&buf[..usize::try_from(n).expect("int cast")])
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Request
// ──────────────────────────────────────────────────────────────────────────

pub(crate) struct Head<'a> {
    pub(crate) target: &'a [u8],
    /// Or `host`, if there is none (RFC 9114 §4.3.1).
    pub(crate) authority: &'a [u8],
    pub(crate) content_length: Option<u64>,
    /// Their names are in lowercase.
    pub(crate) fields: &'a [Header],
}

impl<'a> Head<'a> {
    fn field(&self, name: &[u8]) -> &'a [u8] {
        if name == b"host" {
            return self.authority;
        }
        let field = self.fields.iter().find(|field| field.name_bytes() == name);
        field.map_or(b"", Header::value_bytes)
    }

    /// False if no handler took it.
    pub(crate) fn dispatch<Res>(
        self,
        method: Method,
        routes: &request::Routes<Res, Request>,
        response: &Res,
    ) -> bool {
        let path = &self.target[..NOT_QUESTION_MARK.prefix_len(self.target)];
        routes.dispatch(path, response, &mut Routed::new(method, self), || {})
    }
}

bun_opaque::opaque_handle! { pub struct Request; }

impl Handle<Head<'_>> for Request {
    fn of<'r>(request: &'r Routed<'_, Head<'_>>) -> &'r Self {
        // SAFETY: it has no bytes, and `request` is aligned for it.
        unsafe { &*ptr::from_ref(request).cast() }
    }
}

impl Request {
    fn routed(&self) -> &Routed<'_, Head<'_>> {
        // SAFETY: from `of`.
        unsafe { &*self.as_mut_ptr().cast() }
    }
    pub fn set_yield(&self, y: bool) {
        self.routed().has_yielded.set(y)
    }
    pub fn url(&self) -> &[u8] {
        self.routed().head.target
    }
    pub fn method(&self) -> Method {
        self.routed().method
    }
    pub fn content_length(&self) -> Option<u64> {
        self.routed().head.content_length
    }
    pub fn header(&self, name: &[u8]) -> Option<&[u8]> {
        Some(self.routed().head.field(name)).filter(|value| !value.is_empty())
    }
    pub fn parameters(&self) -> &Parameters<'_> {
        &self.routed().parameters
    }
}

/// The regular fields, and the authority as the only `host` after them. `index` starts at 0.
#[unsafe(no_mangle)]
extern "C" fn Bun__MuxRequest__nextField(
    request: &Request,
    index: &mut usize,
    name: Out<'_>,
    value: Out<'_>,
) -> bool {
    let head = &request.routed().head;
    let field = loop {
        *index += 1;
        match head.fields.get(*index - 1) {
            Some(field) => match field.name_bytes() {
                [b':', ..] | b"host" => {}
                name => break (name, field.value_bytes()),
            },
            None if *index == head.fields.len() + 1 => {
                break (&b"host"[..], head.authority);
            }
            None => return false,
        }
    };
    name.write(field.0.into());
    value.write(field.1.into());
    true
}

type RouteTable = request::Routes<Response, Request>;

/// SAFETY: there are `len` of the `fields`.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_h3_dispatch(
    routes: &RouteTable,
    response: &mut Response,
    fields: *const Header,
    len: c_uint,
) {
    // SAFETY: forwarded.
    let fields = unsafe { bun_core::ffi::slice(fields, len as usize) };
    let mut checked = bun_http2::server::Head::default();
    for field in fields {
        checked.add_field(field.name_bytes(), field.value_bytes(), 0);
    }
    let status: &[u8] = match checked.known_method() {
        _ if checked.is_malformed() => b"400 Bad Request",
        None => b"501 Not Implemented",
        Some(method) => {
            let content_length = checked.content_length;
            let declared = content_length.unwrap_or(u64::MAX);
            c::uws_h3_res_begin_request_body(response, declared, checked.expects_continue);
            let head = Head {
                target: checked.path,
                authority: checked.authority(),
                content_length,
                fields,
            };
            if head.dispatch(method, routes, response) {
                return;
            }
            b"404 Not Found"
        }
    };
    response.write_status(status);
    response.end(b"", false);
}

/// SAFETY: there are `len` of the `fields`.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_h3_are_trailers_valid(fields: *const Header, len: c_uint) -> bool {
    // SAFETY: forwarded.
    (unsafe { bun_core::ffi::slice(fields, len as usize) }.iter())
        .all(|field| is_valid_trailer(field.name_bytes(), field.value_bytes()))
}

// ──────────────────────────────────────────────────────────────────────────
// Response
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_ffi! { pub struct Response; }

impl Response {
    pub fn end(&mut self, data: &[u8], close_connection: bool) {
        // SAFETY: self is a live FFI handle; data ptr/len valid for read
        unsafe { c::uws_h3_res_end(self, data.as_ptr(), data.len(), close_connection) }
    }
    pub(crate) fn try_end(&mut self, data: &[u8], total: usize, close_connection: bool) -> bool {
        // SAFETY: self is a live FFI handle; data ptr/len valid for read
        unsafe { c::uws_h3_res_try_end(self, data.as_ptr(), data.len(), total, close_connection) }
    }
    pub(crate) fn accept_request_body(&mut self) -> bool {
        c::uws_h3_res_accept_request_body(self)
    }
    pub fn end_without_body(&mut self, _close_connection: bool) {
        c::uws_h3_res_end_without_body(self)
    }
    pub(crate) fn end_stream(&mut self, close_connection: bool) {
        c::uws_h3_res_end_stream(self, close_connection)
    }
    pub(crate) fn end_send_file(&mut self, write_offset: u64, close_connection: bool) {
        c::uws_h3_res_end_sendfile(self, write_offset, close_connection)
    }
    /// H3 streams tear down through the QUIC engine; the TCP close-when-idle
    /// gate has no equivalent here.
    pub(crate) fn close_if_done_and_marked(&mut self) {}
    pub(crate) fn write(&mut self, data: &[u8]) -> WriteResult {
        let mut len: usize = data.len();
        // SAFETY: self is a live FFI handle; data ptr valid for read; len out-ptr is a valid local
        if unsafe { c::uws_h3_res_write(self, data.as_ptr(), &raw mut len) } {
            WriteResult::WantMore(len)
        } else {
            WriteResult::Backpressure(len)
        }
    }
    pub(crate) fn try_write_body(&mut self, data: &[u8], _is_first: bool) -> usize {
        // node:http (the only caller) never reaches HTTP/3; fall through to
        // the copying write for AnyResponse dispatch parity.
        let _ = self.write(data);
        data.len()
    }
    pub(crate) fn spill_body(&mut self, data: &[u8]) {
        let _ = self.write(data);
    }
    pub fn write_status(&mut self, status: &[u8]) {
        // SAFETY: self is a live FFI handle; status ptr/len valid for read
        unsafe { c::uws_h3_res_write_status(self, status.as_ptr(), status.len()) }
    }
    pub fn write_header(&mut self, key: &[u8], value: &[u8]) {
        // SAFETY: self is a live FFI handle; key/value ptr+len valid for read
        unsafe {
            c::uws_h3_res_write_header(self, key.as_ptr(), key.len(), value.as_ptr(), value.len())
        }
    }
    pub(crate) fn write_header_int(&mut self, key: &[u8], value: u64) {
        // SAFETY: self is a live FFI handle; key ptr/len valid for read
        unsafe { c::uws_h3_res_write_header_int(self, key.as_ptr(), key.len(), value) }
    }
    pub(crate) fn write_informational(&mut self, _data: &[u8]) {
        // node:http (the only caller) never reaches HTTP/3; kept for AnyResponse dispatch parity.
    }
    pub(crate) fn flush_headers(&mut self, immediate: bool) {
        c::uws_h3_res_flush_headers(self, immediate)
    }
    pub(crate) fn pause(&mut self) {
        c::uws_h3_res_pause(self)
    }
    pub(crate) fn resume(&mut self) {
        c::uws_h3_res_resume(self)
    }
    pub(crate) fn timeout(&mut self, seconds: u8) {
        c::uws_h3_res_timeout(self, seconds)
    }
    pub(crate) fn reset_timeout(&mut self) {
        c::uws_h3_res_reset_timeout(self)
    }
    pub(crate) fn get_buffered_amount(&mut self) -> u64 {
        c::uws_h3_res_get_buffered_amount(self)
    }
    pub(crate) fn has_responded(&mut self) -> bool {
        c::uws_h3_res_has_responded(self)
    }
    pub(crate) fn state(&mut self) -> State {
        c::uws_h3_res_state(self)
    }
    pub(crate) fn should_close_connection(&mut self) -> bool {
        self.state().is_http_connection_close()
    }
    /// `us_quic_on_close` frees the stream right after its close callback: a live handle is never closed.
    pub(crate) fn is_closed(&self) -> bool {
        false
    }
    pub(crate) fn is_corked(&self) -> bool {
        false
    }
    pub(crate) fn uncork(&mut self) {}
    pub(crate) fn is_connect_request(&self) -> bool {
        false
    }
    pub(crate) fn prepare_for_sendfile(&mut self) {}
    pub(crate) fn get_remote_socket_info(&mut self) -> Option<SocketAddress> {
        let mut port: i32 = 0;
        let mut is_ipv6: bool = false;
        let mut ip_ptr: *const u8 = ptr::null();
        let len = c::uws_h3_res_get_remote_address_info(self, &mut ip_ptr, &mut port, &mut is_ipv6);
        if len == 0 {
            return None;
        }
        // SAFETY: uws returns a pointer+len pair valid until the next address lookup
        // on this thread; copied before returning.
        let ip = unsafe { bun_core::ffi::slice(ip_ptr, len) };
        Some(SocketAddress::new(ip, port, is_ipv6))
    }
    pub(crate) fn force_close(&mut self) {
        c::uws_h3_res_force_close(self)
    }

    pub(crate) fn on_writable<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, u64, AnyResponse) -> bool + Copy + 'static,
    {
        c::uws_h3_res_on_writable(self, Some(on_writable_thunk::<_, Self, UD, H>), ud.cast())
    }
    pub(crate) fn clear_on_writable(&mut self) {
        c::uws_h3_res_clear_on_writable(self)
    }
    pub(crate) fn on_aborted<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h3_res_on_aborted(
            self,
            Some(on_aborted_or_timeout_thunk::<_, Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_aborted(&mut self) {
        c::uws_h3_res_on_aborted(self, None, ptr::null_mut())
    }
    pub fn on_timeout<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h3_res_on_timeout(
            self,
            Some(on_aborted_or_timeout_thunk::<_, Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_timeout(&mut self) {
        c::uws_h3_res_on_timeout(self, None, ptr::null_mut())
    }
    pub(crate) fn on_data<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        c::uws_h3_res_on_data(self, Some(on_data_thunk::<_, Self, UD, H>()), ud.cast())
    }
    pub(crate) fn clear_on_data(&mut self) {
        c::uws_h3_res_on_data(self, None, ptr::null_mut())
    }
    pub(crate) fn corked(&mut self, handler: impl FnOnce()) {
        // H3 has no corking; call the handler immediately.
        let _ = self;
        handler();
    }
    pub(crate) fn run_corked_with_type<UD>(&mut self, handler: fn(&UD), ud: &UD) {
        CorkContext::with(
            move || handler(ud),
            |ctx, callback| c::uws_h3_res_cork(self, ctx, callback),
        )
    }
}

// ──────────────────────────────────────────────────────────────────────────
// App
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! { pub struct App; }

#[derive(Debug, strum::IntoStaticStr)]
pub enum AddServerNameError {
    FailedToAddServerName,
}
bun_core::impl_tag_error!(AddServerNameError);

use c::uws_h3_app_destroy;
bun_opaque::owned_handle! { OwnedHandle(App) => uws_h3_app_destroy; }

pub struct OwnedApp {
    app: OwnedHandle,
    _routes: Rc<RouteTable>,
}

impl OwnedApp {
    pub fn new(
        opts: &BunSocketContextOptions,
        idle_timeout_s: u32,
        max_request_body_size: u64,
    ) -> Option<Self> {
        let routes = Rc::<RouteTable>::default();
        // SAFETY: `routes` is dropped after the app is destroyed.
        let app = unsafe {
            let routes = Rc::as_ptr(&routes).cast();
            c::uws_h3_create_app(*opts, idle_timeout_s, max_request_body_size, routes)
        };
        Some(Self {
            app: app?,
            _routes: routes,
        })
    }
}

impl core::ops::Deref for OwnedApp {
    type Target = App;

    fn deref(&self) -> &App {
        &self.app
    }
}

/// An HTTP/3 app, initialized by `set_app`, and its listen socket.
#[derive(Default)]
pub struct Endpoint {
    app: OnceCell<OwnedApp>,
    listener: Listener,
    /// A graceful stop moves `listener` here, so that a later abrupt stop can close it.
    draining_listener: Listener,
}

#[derive(Default)]
struct Listener(Cell<Option<NonNull<ListenSocket>>>);

impl Listener {
    fn get(&self) -> Option<&ListenSocket> {
        // SAFETY: the socket lives as long as its app, which is a field of the same `Endpoint` as `self`.
        self.0.get().map(|socket| unsafe { socket.as_ref() })
    }

    fn take(&self) -> Option<&ListenSocket> {
        self.get().inspect(|_| self.0.set(None))
    }
}

impl Endpoint {
    pub fn set_app(&self, app: OwnedApp) {
        self.app.get_or_init(|| app);
    }

    pub fn app(&self) -> Option<&App> {
        self.app.get().map(|app| &**app)
    }

    pub fn listener(&self) -> Option<&ListenSocket> {
        self.listener.get()
    }

    pub fn listen(
        &self,
        host: Option<CStrRef<'_>>,
        port: u16,
        options: i32,
    ) -> Option<&ListenSocket> {
        let socket = c::uws_h3_app_listen_with_config(self.app()?, host, port, options)?;
        self.listener.0.set(Some(socket.into()));
        Some(socket)
    }

    pub fn stop(&self, abrupt: bool) {
        let listener = self.listener.take();
        if !abrupt {
            if let (Some(listener), Some(app)) = (listener, self.app()) {
                c::uws_h3_app_close(app);
                self.draining_listener.0.set(Some(listener.into()));
            }
        } else if let Some(listener) = listener.or_else(|| self.draining_listener.take()) {
            c::uws_h3_listen_socket_close(listener);
        }
    }
}

impl App {
    pub fn add_server_name_with_options(
        &self,
        hostname: &bun_core::ZStr,
        opts: &BunSocketContextOptions,
    ) -> Result<(), AddServerNameError> {
        if !c::uws_h3_app_add_server_name(self, hostname.into(), *opts) {
            return Err(AddServerNameError::FailedToAddServerName);
        }
        Ok(())
    }
    /// Returns true if the app has no open UDP socket and no QUIC connection left.
    pub fn is_released(&self) -> bool {
        c::uws_h3_app_is_released(self)
    }
    /// `handler` runs when [`Self::is_released`] becomes true.
    /// SAFETY: `data` outlives the app, and `handler` neither enters the QUIC engine nor drops the app.
    pub unsafe fn on_released<U, H>(&self, data: &U, _handler: H)
    where
        H: Fn(&U) + Copy + 'static,
    {
        extern "C" fn cb<U, H>(data: *mut c_void)
        where
            H: Fn(&U) + Copy + 'static,
        {
            // SAFETY: `data` is live by the contract of `on_released`.
            thunk::zst::<H>()(unsafe { &*data.cast() })
        }
        let data = ptr::from_ref(data).cast_mut().cast();
        // SAFETY: guaranteed by the caller.
        unsafe { c::uws_h3_app_on_released(self, cb::<U, H>, data) }
    }
    fn routes(&self) -> &RouteTable {
        // SAFETY: `OwnedApp` owns both.
        unsafe { &*c::uws_h3_app_routes(self).cast() }
    }
    pub fn clear_routes(&self) {
        self.routes().clear()
    }
}

impl Sealed for Router<'_, App> {}
impl<'r> Routes<'r> for Router<'r, App> {
    type Request = Request;
    type Response<'a> = &'a mut Response;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, &mut Response) + Copy + 'static,
    {
        let handler: Handler<Response, Request> = |res, req, data| {
            thunk::zst::<H>()(data.cast(), req, Response::as_handle(res.as_mut_ptr()))
        };
        self.0.routes().add(method, pattern, handler, data.cast())
    }
}

// ──────────────────────────────────────────────────────────────────────────
// extern "C"
// ──────────────────────────────────────────────────────────────────────────

mod c {
    use super::*;

    // Opaque handles in this module are `#[repr(C)]` with a zero-sized `UnsafeCell`,
    // so `&T`/`&mut T` are ABI-identical to a non-null pointer. Shims whose
    // only pointer arg is the opaque handle (plus value types) are `safe fn`.
    unsafe extern "C" {
        pub(super) fn uws_h3_create_app(
            opts: BunSocketContextOptions,
            idle_timeout_s: u32,
            max_request_body_size: u64,
            routes: *const c_void,
        ) -> Option<OwnedHandle>;
        pub(super) fn uws_h3_app_destroy(app: *mut App);
        pub(super) safe fn uws_h3_app_close(app: &App);
        pub(super) safe fn uws_h3_app_is_released(app: &App) -> bool;
        pub(super) fn uws_h3_app_on_released(
            app: &App,
            cb: extern "C" fn(user: *mut c_void),
            user: *mut c_void,
        );
        pub(super) safe fn uws_h3_app_routes(app: &App) -> *const c_void;
        pub(super) safe fn uws_h3_app_add_server_name(
            app: &App,
            hostname: CStrRef<'_>,
            opts: BunSocketContextOptions,
        ) -> bool;
        pub(super) safe fn uws_h3_res_begin_request_body(
            res: &mut Response,
            content_length: u64,
            expects_continue: bool,
        );
        pub(super) safe fn uws_h3_app_listen_with_config<'a>(
            app: &'a App,
            host: Option<CStrRef<'_>>,
            port: u16,
            options: i32,
        ) -> Option<&'a ListenSocket>;
        pub(super) safe fn uws_h3_listen_socket_port(ls: &ListenSocket) -> i32;
        pub(super) safe fn uws_h3_listen_socket_local_address(
            ls: &ListenSocket,
            buf: &mut [u8; 16],
        ) -> c_int;
        pub(super) safe fn uws_h3_listen_socket_close(ls: &ListenSocket);

        pub(super) safe fn uws_h3_res_state(res: &mut Response) -> State;
        pub(super) fn uws_h3_res_end(res: *mut Response, p: *const u8, n: usize, close: bool);
        pub(super) safe fn uws_h3_res_end_stream(res: &mut Response, close: bool);
        pub(super) safe fn uws_h3_res_force_close(res: &mut Response);
        pub(super) fn uws_h3_res_try_end(
            res: *mut Response,
            p: *const u8,
            n: usize,
            total: usize,
            close: bool,
        ) -> bool;
        pub(super) safe fn uws_h3_res_accept_request_body(res: &mut Response) -> bool;
        pub(super) safe fn uws_h3_res_end_without_body(res: &mut Response);
        pub(super) safe fn uws_h3_res_pause(res: &mut Response);
        pub(super) safe fn uws_h3_res_resume(res: &mut Response);
        pub(super) fn uws_h3_res_write_status(res: *mut Response, p: *const u8, n: usize);
        pub(super) fn uws_h3_res_write_header(
            res: *mut Response,
            kp: *const u8,
            kn: usize,
            vp: *const u8,
            vn: usize,
        );
        pub(super) fn uws_h3_res_write_header_int(
            res: *mut Response,
            kp: *const u8,
            kn: usize,
            v: u64,
        );
        pub(super) safe fn uws_h3_res_flush_headers(res: &mut Response, immediate: bool);
        pub(super) fn uws_h3_res_write(res: *mut Response, p: *const u8, len: *mut usize) -> bool;
        pub(super) safe fn uws_h3_res_has_responded(res: &mut Response) -> bool;
        pub(super) safe fn uws_h3_res_get_buffered_amount(res: &mut Response) -> u64;
        pub(super) safe fn uws_h3_res_reset_timeout(res: &mut Response);
        pub(super) safe fn uws_h3_res_timeout(res: &mut Response, seconds: u8);
        pub(super) safe fn uws_h3_res_end_sendfile(res: &mut Response, off: u64, close: bool);
        // safe: `&mut Response` is ABI-identical to a non-null `*mut`;
        // `cb`/`ud` are stored opaquely (never dereferenced by the C++ shim
        // itself) — no preconditions on this call.
        pub(super) safe fn uws_h3_res_on_writable(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, u64, *mut c_void) -> bool>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_clear_on_writable(res: &mut Response);
        pub(super) safe fn uws_h3_res_on_aborted(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_on_timeout(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_on_data(
            res: &mut Response,
            cb: Option<OnDataCallback<Response>>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_cork<'f>(
            res: &mut Response,
            ctx: CorkContext<'f>,
            callback: CorkCallback<'f>,
        );
        // Out-params are `&mut` (non-null, valid for write); the C shim only
        // stores into them and returns a length — no read-through precondition.
        pub(super) safe fn uws_h3_res_get_remote_address_info(
            res: &mut Response,
            ip: &mut *const u8,
            port: &mut i32,
            is_ipv6: &mut bool,
        ) -> usize;
    }
}
