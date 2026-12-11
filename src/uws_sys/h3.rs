//! HTTP/3 bindings. Method names mirror NewApp/NewResponse 1:1 so callers
//! (including the AnyResponse dispatch arms) see the same surface regardless
//! of transport.

use core::cell::{Cell, OnceCell};
use core::ffi::{c_int, c_void};
use core::net::{IpAddr, SocketAddr};
use core::ptr::{self, NonNull};

use crate::response::{
    CorkCallback, CorkContext, OnDataCallback, State, WriteResult, on_aborted_or_timeout_thunk,
    on_data_thunk, on_writable_thunk,
};
use crate::router::sealed::{Clear, Sealed};
use crate::router::{RouteKind, Router, Routes};
use crate::socket_context::BunSocketContextOptions;
use crate::stream_web_socket::{Handlers, Stream, StreamWebSocket};
use crate::{AnyResponse, AnyWebSocket, SocketAddress, UsIoVec, thunk};
use bun_core::CStrRef;
use bun_http_types::Method::Method;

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

bun_opaque::opaque_handle! { pub struct Request; }

impl Request {
    pub fn set_yield(&self, y: bool) {
        c::uws_h3_req_set_yield(self, y)
    }
    pub fn url(&self) -> &[u8] {
        let mut url = UsIoVec::new(b"");
        c::uws_h3_req_get_url(self, &mut url);
        url.as_slice()
    }
    pub fn method(&self) -> &[u8] {
        let mut method = UsIoVec::new(b"");
        c::uws_h3_req_get_method(self, &mut method);
        method.as_slice()
    }
    pub fn content_length(&self) -> Option<u64> {
        let length = c::uws_h3_req_get_content_length(self);
        (length != u64::MAX).then_some(length)
    }
    pub fn header(&self, name: &[u8]) -> Option<&[u8]> {
        let mut value = UsIoVec::new(b"");
        c::uws_h3_req_get_header(self, &UsIoVec::new(name), &mut value);
        Some(value.as_slice()).filter(|value| !value.is_empty())
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Response
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! { pub struct Response; }

impl Response {
    pub fn end(&self, data: &[u8], close_connection: bool) {
        c::uws_h3_res_end(self, &UsIoVec::new(data), close_connection)
    }
    pub(crate) fn try_end(&self, data: &[u8], total: usize, close_connection: bool) -> bool {
        c::uws_h3_res_try_end(self, &UsIoVec::new(data), total, close_connection)
    }
    pub(crate) fn accept_request_body(&self) -> bool {
        c::uws_h3_res_accept_request_body(self)
    }
    pub fn end_without_body(&self, _close_connection: bool) {
        c::uws_h3_res_end_without_body(self)
    }
    pub(crate) fn end_stream(&self, close_connection: bool) {
        c::uws_h3_res_end_stream(self, close_connection)
    }
    pub(crate) fn end_send_file(&self, write_offset: u64, close_connection: bool) {
        c::uws_h3_res_end_sendfile(self, write_offset, close_connection)
    }
    /// H3 streams tear down through the QUIC engine; the TCP close-when-idle
    /// gate has no equivalent here.
    pub(crate) fn close_if_done_and_marked(&self) {}
    pub(crate) fn write(&self, data: &[u8]) -> WriteResult {
        let mut len = 0;
        if c::uws_h3_res_write(self, &UsIoVec::new(data), &mut len) {
            WriteResult::WantMore(len)
        } else {
            WriteResult::Backpressure(len)
        }
    }
    pub(crate) fn try_write_body(&self, data: &[u8], _is_first: bool) -> usize {
        // node:http (the only caller) never reaches HTTP/3; fall through to
        // the copying write for AnyResponse dispatch parity.
        let _ = self.write(data);
        data.len()
    }
    pub(crate) fn spill_body(&self, data: &[u8]) {
        let _ = self.write(data);
    }
    pub fn write_status(&self, status: &[u8]) {
        c::uws_h3_res_write_status(self, &UsIoVec::new(status))
    }
    pub fn write_header(&self, key: &[u8], value: &[u8]) {
        c::uws_h3_res_write_header(self, &UsIoVec::new(key), &UsIoVec::new(value))
    }
    pub(crate) fn write_header_int(&self, key: &[u8], value: u64) {
        c::uws_h3_res_write_header_int(self, &UsIoVec::new(key), value)
    }
    pub(crate) fn write_informational(&self, _data: &[u8]) {
        // node:http (the only caller) never reaches HTTP/3; kept for AnyResponse dispatch parity.
    }
    pub(crate) fn flush_headers(&self, immediate: bool) {
        c::uws_h3_res_flush_headers(self, immediate)
    }
    pub(crate) fn pause(&self) {
        c::uws_h3_res_pause(self)
    }
    pub(crate) fn resume(&self) {
        c::uws_h3_res_resume(self)
    }
    pub(crate) fn timeout(&self, seconds: u8) {
        c::uws_h3_res_timeout(self, seconds)
    }
    pub(crate) fn reset_timeout(&self) {
        c::uws_h3_res_reset_timeout(self)
    }
    pub(crate) fn get_buffered_amount(&self) -> u64 {
        c::uws_h3_res_get_buffered_amount(self)
    }
    pub(crate) fn has_responded(&self) -> bool {
        c::uws_h3_res_has_responded(self)
    }
    pub(crate) fn state(&self) -> State {
        c::uws_h3_res_state(self)
    }
    pub(crate) fn should_close_connection(&self) -> bool {
        self.state().is_http_connection_close()
    }
    /// `us_quic_on_close` frees the stream right after its close callback: a live handle is never closed.
    pub(crate) fn is_closed(&self) -> bool {
        false
    }
    /// The request is an Extended CONNECT for a WebSocket (RFC 9220 §3). Only an upgrade answers one with a 2xx status.
    pub fn is_websocket_connect(&self) -> bool {
        c::uws_h3_res_is_websocket_connect(self)
    }
    /// Unanswered, and neither side has ended the stream.
    pub fn can_upgrade(&self) -> bool {
        c::uws_h3_res_can_accept_tunnel(self)
    }
    pub(crate) fn is_corked(&self) -> bool {
        false
    }
    pub(crate) fn uncork(&self) {}
    pub(crate) fn is_connect_request(&self) -> bool {
        false
    }
    pub(crate) fn prepare_for_sendfile(&self) {}
    pub(crate) fn get_remote_socket_info(&self) -> Option<SocketAddress> {
        let (mut ip, mut port) = ([0; 16], 0);
        let ip = match c::uws_h3_res_get_remote_address_info(self, &mut ip, &mut port) {
            0 => return None,
            4 => IpAddr::from(*ip.first_chunk::<4>()?),
            _ => IpAddr::from(ip),
        };
        Some(SocketAddr::new(ip, port).into())
    }
    pub(crate) fn force_close(&self) {
        c::uws_h3_res_force_close(self)
    }

    pub(crate) fn on_writable<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, u64, AnyResponse) -> bool + Copy + 'static,
    {
        c::uws_h3_res_on_writable(self, Some(on_writable_thunk::<Self, UD, H>), ud.cast())
    }
    pub(crate) fn clear_on_writable(&self) {
        c::uws_h3_res_clear_on_writable(self)
    }
    pub(crate) fn on_aborted<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h3_res_on_aborted(
            self,
            Some(on_aborted_or_timeout_thunk::<Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_aborted(&self) {
        c::uws_h3_res_on_aborted(self, None, ptr::null_mut())
    }
    pub fn on_timeout<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h3_res_on_timeout(
            self,
            Some(on_aborted_or_timeout_thunk::<Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_timeout(&self) {
        c::uws_h3_res_on_timeout(self, None, ptr::null_mut())
    }
    pub(crate) fn on_data<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        c::uws_h3_res_on_data(self, Some(on_data_thunk::<Self, UD, H>()), ud.cast())
    }
    pub(crate) fn clear_on_data(&self) {
        c::uws_h3_res_on_data(self, None, ptr::null_mut())
    }
    pub(crate) fn corked(&self, handler: impl FnOnce()) {
        // H3 has no corking; call the handler immediately.
        let _ = self;
        handler();
    }
    pub(crate) fn run_corked_with_type<UD>(&self, handler: fn(&UD), ud: &UD) {
        CorkContext::with(
            move || handler(ud),
            |ctx, callback| c::uws_h3_res_cork(self, ctx, callback),
        )
    }
}

impl Stream for Response {
    fn web_socket(ws: StreamWebSocket<Self>) -> AnyWebSocket<'static> {
        AnyWebSocket::H3(ws)
    }

    fn can_upgrade(&self) -> bool {
        Response::can_upgrade(self)
    }

    fn write_status(&self, status: &[u8]) {
        Response::write_status(self, status)
    }

    fn write_header(&self, key: &[u8], value: &[u8]) {
        Response::write_header(self, key, value)
    }

    fn accept(&self) {
        c::uws_h3_res_accept_tunnel(self)
    }

    fn set_handlers(&self, handlers: &Handlers<Self>, user: *mut c_void) {
        c::uws_h3_res_on_tunnel_data(self, Some(handlers.data), user);
        c::uws_h3_res_on_writable(self, Some(handlers.writable), user);
        c::uws_h3_res_on_timeout(self, Some(handlers.deadline), user);
        c::uws_h3_res_on_aborted(self, Some(handlers.gone), user);
    }

    fn request_read(&self) {
        c::uws_h3_res_request_read(self)
    }

    fn write_pair(&self, head: &[u8], payload: &[u8]) -> bool {
        c::uws_h3_res_write_tunnel_frame(self, &UsIoVec::new(head), &UsIoVec::new(payload))
    }

    fn buffered_amount(&self) -> usize {
        self.get_buffered_amount() as usize
    }

    fn remote_address<'a>(&self, buf: &'a mut [u8]) -> Option<&'a [u8]> {
        let (mut ip, mut port) = ([0; 16], 0);
        let len = c::uws_h3_res_get_remote_address_info(self, &mut ip, &mut port) as usize;
        if len == 0 {
            return None;
        }
        let address = buf.get_mut(..len)?;
        address.copy_from_slice(&ip[..len]);
        Some(address)
    }

    fn set_deadline(&self, seconds: u16) {
        c::uws_h3_res_set_tunnel_deadline(self, seconds)
    }

    fn pause(&self) {
        Response::pause(self)
    }

    fn resume(&self) {
        Response::resume(self)
    }

    fn finish(&self) {
        self.end_stream(false)
    }

    fn cancel(&self) {
        c::uws_h3_res_cancel_tunnel(self)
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
bun_opaque::owned_handle! { pub OwnedApp(App) => uws_h3_app_destroy; }

impl OwnedApp {
    pub fn new(
        opts: &BunSocketContextOptions,
        idle_timeout_s: u32,
        max_request_body_size: u64,
    ) -> Option<Self> {
        c::uws_h3_create_app(*opts, idle_timeout_s, max_request_body_size)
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
}

impl Clear for Router<'_, App> {
    fn clear(self) {
        c::uws_h3_app_clear_routes(self)
    }
}

impl Sealed for Router<'_, App> {}
impl<'r> Routes<'r> for Router<'r, App> {
    type Request = Request;
    type Response<'a> = &'a Response;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, &Response) + Copy + 'static,
    {
        extern "C" fn cb<U, H>(res: &Response, req: &Request, data: *mut c_void)
        where
            H: Fn(*mut U, &Request, &Response) + Copy + 'static,
        {
            thunk::zst::<H>()(data.cast(), req, res)
        }
        if let Some(kind) = RouteKind::from_method(method) {
            c::uws_h3_app_route(self, kind, &UsIoVec::new(pattern), cb::<U, H>, data.cast())
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// extern "C"
// ──────────────────────────────────────────────────────────────────────────

mod c {
    use super::*;

    unsafe extern "C" {
        pub(super) safe fn uws_h3_create_app(
            opts: BunSocketContextOptions,
            idle_timeout_s: u32,
            max_request_body_size: u64,
        ) -> Option<OwnedApp>;
        pub(super) fn uws_h3_app_destroy(app: *mut App);
        pub(super) safe fn uws_h3_app_close(app: &App);
        pub(super) safe fn uws_h3_app_is_released(app: &App) -> bool;
        pub(super) fn uws_h3_app_on_released(
            app: &App,
            cb: extern "C" fn(user: *mut c_void),
            user: *mut c_void,
        );
        pub(super) safe fn uws_h3_app_clear_routes(app: Router<'_, App>);
        pub(super) safe fn uws_h3_app_add_server_name(
            app: &App,
            hostname: CStrRef<'_>,
            opts: BunSocketContextOptions,
        ) -> bool;
        pub(super) safe fn uws_h3_app_route(
            app: Router<'_, App>,
            kind: RouteKind,
            pattern: &UsIoVec<'_>,
            handler: extern "C" fn(&Response, &Request, *mut c_void),
            user_data: *mut c_void,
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

        pub(super) safe fn uws_h3_res_state(res: &Response) -> State;
        pub(super) safe fn uws_h3_res_end(res: &Response, data: &UsIoVec, close: bool);
        pub(super) safe fn uws_h3_res_end_stream(res: &Response, close: bool);
        pub(super) safe fn uws_h3_res_force_close(res: &Response);
        pub(super) safe fn uws_h3_res_is_websocket_connect(res: &Response) -> bool;
        pub(super) safe fn uws_h3_res_can_accept_tunnel(res: &Response) -> bool;
        pub(super) safe fn uws_h3_res_accept_tunnel(res: &Response);
        pub(super) safe fn uws_h3_res_set_tunnel_deadline(res: &Response, seconds: u16);
        pub(super) safe fn uws_h3_res_cancel_tunnel(res: &Response);
        pub(super) safe fn uws_h3_res_request_read(res: &Response);
        pub(super) safe fn uws_h3_res_write_tunnel_frame(
            res: &Response,
            head: &UsIoVec,
            payload: &UsIoVec,
        ) -> bool;
        // The handler may change the bytes that it gets.
        pub(super) safe fn uws_h3_res_on_tunnel_data(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut u8, usize, bool, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_try_end(
            res: &Response,
            data: &UsIoVec,
            total: usize,
            close: bool,
        ) -> bool;
        pub(super) safe fn uws_h3_res_accept_request_body(res: &Response) -> bool;
        pub(super) safe fn uws_h3_res_end_without_body(res: &Response);
        pub(super) safe fn uws_h3_res_pause(res: &Response);
        pub(super) safe fn uws_h3_res_resume(res: &Response);
        pub(super) safe fn uws_h3_res_write_status(res: &Response, data: &UsIoVec);
        pub(super) safe fn uws_h3_res_write_header(res: &Response, key: &UsIoVec, value: &UsIoVec);
        pub(super) safe fn uws_h3_res_write_header_int(res: &Response, key: &UsIoVec, v: u64);
        pub(super) safe fn uws_h3_res_flush_headers(res: &Response, immediate: bool);
        pub(super) safe fn uws_h3_res_write(
            res: &Response,
            data: &UsIoVec,
            written: &mut usize,
        ) -> bool;
        pub(super) safe fn uws_h3_res_has_responded(res: &Response) -> bool;
        pub(super) safe fn uws_h3_res_get_buffered_amount(res: &Response) -> u64;
        pub(super) safe fn uws_h3_res_reset_timeout(res: &Response);
        pub(super) safe fn uws_h3_res_timeout(res: &Response, seconds: u8);
        pub(super) safe fn uws_h3_res_end_sendfile(res: &Response, off: u64, close: bool);
        pub(super) safe fn uws_h3_res_on_writable(
            res: &Response,
            cb: Option<extern "C" fn(&Response, u64, *mut c_void) -> bool>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_clear_on_writable(res: &Response);
        pub(super) safe fn uws_h3_res_on_aborted(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_on_timeout(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_on_data(
            res: &Response,
            cb: Option<OnDataCallback<Response>>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h3_res_cork<'f>(
            res: &Response,
            ctx: CorkContext<'f>,
            callback: CorkCallback<'f>,
        );
        pub(super) safe fn uws_h3_res_get_remote_address_info(
            res: &Response,
            ip: &mut [u8; 16],
            port: &mut u16,
        ) -> c_int;

        pub(super) safe fn uws_h3_req_set_yield(req: &Request, y: bool);
        pub(super) safe fn uws_h3_req_get_url<'a>(req: &'a Request, out: &mut UsIoVec<'a>);
        pub(super) safe fn uws_h3_req_get_method<'a>(req: &'a Request, out: &mut UsIoVec<'a>);
        pub(super) safe fn uws_h3_req_get_content_length(req: &Request) -> u64;
        pub(super) safe fn uws_h3_req_get_header<'a>(
            req: &'a Request,
            name: &UsIoVec<'_>,
            out: &mut UsIoVec<'a>,
        );
    }
}
