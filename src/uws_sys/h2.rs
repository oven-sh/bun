//! HTTP/2 bindings. Method names mirror NewApp/NewResponse (and h3) 1:1 so
//! callers (including the AnyResponse dispatch arms) see the same surface
//! regardless of transport. Requests are [`crate::h3::Request`]: both
//! transports hand C++ the same decoded header list.

use core::ffi::c_void;
use core::ptr;

use crate::response::{
    CorkCallback, CorkContext, OnDataCallback, State, WriteResult, on_aborted_or_timeout_thunk,
    on_data_thunk, on_writable_thunk,
};
use crate::router::sealed::{Clear, Sealed};
use crate::router::{RouteKind, Router, Routes};
use crate::stream_web_socket::{Handlers, Stream, StreamWebSocket};
use crate::{AnyResponse, AnyWebSocket, SocketAddress, UsIoVec, thunk, us_socket_t};
use bun_http_types::Method::Method;

pub use crate::h3::Request;

// ──────────────────────────────────────────────────────────────────────────
// Response
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! { pub struct Response; }

impl Response {
    pub fn end(&self, data: &[u8], close_connection: bool) {
        c::uws_h2_res_end(self, &UsIoVec::new(data), close_connection)
    }
    pub(crate) fn try_end(&self, data: &[u8], total: usize, close_connection: bool) -> bool {
        c::uws_h2_res_try_end(self, &UsIoVec::new(data), total, close_connection)
    }
    pub(crate) fn accept_request_body(&self) -> bool {
        c::uws_h2_res_accept_request_body(self)
    }
    pub fn end_without_body(&self, _close_connection: bool) {
        c::uws_h2_res_end_without_body(self)
    }
    pub(crate) fn end_stream(&self, close_connection: bool) {
        c::uws_h2_res_end_stream(self, close_connection)
    }
    pub(crate) fn end_send_file(&self, write_offset: u64, close_connection: bool) {
        c::uws_h2_res_end_sendfile(self, write_offset, close_connection)
    }
    /// Streams share a connection; the TCP close-when-idle gate has no per-stream equivalent.
    pub(crate) fn close_if_done_and_marked(&self) {}
    pub(crate) fn write(&self, data: &[u8]) -> WriteResult {
        let mut len = 0;
        if c::uws_h2_res_write(self, &UsIoVec::new(data), &mut len) {
            WriteResult::WantMore(len)
        } else {
            WriteResult::Backpressure(len)
        }
    }
    pub(crate) fn try_write_body(&self, data: &[u8], _is_first: bool) -> usize {
        // node:http (the only caller) never reaches HTTP/2; fall through to
        // the copying write for AnyResponse dispatch parity.
        let _ = self.write(data);
        data.len()
    }
    pub(crate) fn spill_body(&self, data: &[u8]) {
        let _ = self.write(data);
    }
    pub fn write_status(&self, status: &[u8]) {
        c::uws_h2_res_write_status(self, &UsIoVec::new(status))
    }
    pub fn write_header(&self, key: &[u8], value: &[u8]) {
        c::uws_h2_res_write_header(self, &UsIoVec::new(key), &UsIoVec::new(value))
    }
    pub(crate) fn write_header_int(&self, key: &[u8], value: u64) {
        c::uws_h2_res_write_header_int(self, &UsIoVec::new(key), value)
    }
    pub(crate) fn write_informational(&self, _data: &[u8]) {
        // node:http (the only caller) never reaches HTTP/2; kept for AnyResponse dispatch parity.
    }
    pub(crate) fn flush_headers(&self, immediate: bool) {
        c::uws_h2_res_flush_headers(self, immediate)
    }
    /// The handler started consuming the request body: widen this stream's
    /// receive window from the small initial value.
    pub fn grow_request_window(&self) {
        c::uws_h2_res_grow_request_window(self)
    }
    pub(crate) fn pause(&self) {
        c::uws_h2_res_pause(self)
    }
    pub(crate) fn resume(&self) {
        c::uws_h2_res_resume(self)
    }
    pub(crate) fn timeout(&self, seconds: u8) {
        c::uws_h2_res_timeout(self, seconds)
    }
    pub(crate) fn reset_timeout(&self) {
        c::uws_h2_res_reset_timeout(self)
    }
    pub(crate) fn get_buffered_amount(&self) -> u64 {
        c::uws_h2_res_get_buffered_amount(self)
    }
    pub(crate) fn has_responded(&self) -> bool {
        c::uws_h2_res_has_responded(self)
    }
    pub(crate) fn state(&self) -> State {
        c::uws_h2_res_state(self)
    }
    pub(crate) fn should_close_connection(&self) -> bool {
        self.state().is_http_connection_close()
    }
    /// True once the stream is retired (peer reset, connection closed, or
    /// `server.stop(true)` from inside the handler) even if onAborted was not
    /// armed yet; the handle stays valid until the current call unwinds.
    pub(crate) fn is_closed(&self) -> bool {
        c::uws_h2_res_is_closed(self)
    }
    /// END_STREAM on the HEADERS frame, or `content-length: 0`.
    pub fn request_body_ended(&self) -> bool {
        c::uws_h2_res_request_body_ended(self)
    }
    /// The request is an Extended CONNECT for a WebSocket (RFC 8441 §4). Only an upgrade answers one with a 2xx status.
    pub fn is_websocket_connect(&self) -> bool {
        c::uws_h2_res_is_websocket_connect(self)
    }
    /// Unanswered, and neither side has ended the stream.
    pub fn can_upgrade(&self) -> bool {
        c::uws_h2_res_can_accept_tunnel(self)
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
        c::uws_h2_res_socket(self).remote_endpoint().map(Into::into)
    }
    pub(crate) fn force_close(&self) {
        c::uws_h2_res_force_close(self)
    }

    pub(crate) fn on_writable<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, u64, AnyResponse) -> bool + Copy + 'static,
    {
        c::uws_h2_res_on_writable(self, Some(on_writable_thunk::<Self, UD, H>), ud.cast())
    }
    pub(crate) fn clear_on_writable(&self) {
        c::uws_h2_res_clear_on_writable(self)
    }
    pub(crate) fn on_aborted<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h2_res_on_aborted(
            self,
            Some(on_aborted_or_timeout_thunk::<Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_aborted(&self) {
        c::uws_h2_res_on_aborted(self, None, ptr::null_mut())
    }
    pub fn on_timeout<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h2_res_on_timeout(
            self,
            Some(on_aborted_or_timeout_thunk::<Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_timeout(&self) {
        c::uws_h2_res_on_timeout(self, None, ptr::null_mut())
    }
    pub(crate) fn on_data<UD, H>(&self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        c::uws_h2_res_on_data(self, Some(on_data_thunk::<Self, UD, H>()), ud.cast())
    }
    pub(crate) fn clear_on_data(&self) {
        c::uws_h2_res_on_data(self, None, ptr::null_mut())
    }
    pub(crate) fn corked<F: FnOnce()>(&self, f: F) {
        CorkContext::with(f, |ctx, callback| c::uws_h2_res_cork(self, ctx, callback))
    }
    pub(crate) fn run_corked_with_type<UD>(&self, handler: fn(&UD), ud: &UD) {
        self.corked(move || handler(ud))
    }
}

impl Stream for Response {
    fn web_socket(ws: StreamWebSocket<Self>) -> AnyWebSocket<'static> {
        AnyWebSocket::H2(ws)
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
        c::uws_h2_res_accept_tunnel(self)
    }

    fn set_handlers(&self, handlers: &Handlers<Self>, user: *mut c_void) {
        c::uws_h2_res_on_tunnel_data(self, Some(handlers.data), user);
        c::uws_h2_res_on_writable(self, Some(handlers.writable), user);
        c::uws_h2_res_on_timeout(self, Some(handlers.deadline), user);
        c::uws_h2_res_on_aborted(self, Some(handlers.gone), user);
    }

    fn write_pair(&self, head: &[u8], payload: &[u8]) -> bool {
        c::uws_h2_res_write_tunnel_frame(self, &UsIoVec::new(head), &UsIoVec::new(payload))
    }

    fn request_read(&self) {
        c::uws_h2_res_request_read(self)
    }

    fn buffered_amount(&self) -> usize {
        self.get_buffered_amount() as usize
    }

    fn remote_address<'a>(&self, buf: &'a mut [u8]) -> Option<&'a [u8]> {
        c::uws_h2_res_socket(self).remote_address(buf).ok()
    }

    fn set_deadline(&self, seconds: u16) {
        c::uws_h2_res_set_tunnel_deadline(self, seconds)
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
        c::uws_h2_res_cancel(self)
    }
}

// ──────────────────────────────────────────────────────────────────────────
// App
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_handle! { pub struct App; }

use c::uws_h2_app_destroy;
bun_opaque::owned_handle! { pub(crate) OwnedApp(App) => uws_h2_app_destroy; }

impl App {
    /// Streams parked on backpressure need another drain pass outside the
    /// current call; `cb(app, ctx)` should arrange for [`drain`] to run soon.
    /// SAFETY: `cb` neither drains nor drops the app.
    pub unsafe fn on_schedule_drain(&self, cb: extern "C" fn(app: &App, ctx: *mut c_void)) {
        // SAFETY: guaranteed by the caller.
        unsafe { c::uws_h2_app_on_schedule_drain(self, cb) }
    }
    /// Returns true if more streams are still queued (keep the task).
    pub fn drain(&self) -> bool {
        c::uws_h2_app_drain(self)
    }
}

impl Clear for Router<'_, App> {
    fn clear(self) {
        c::uws_h2_app_clear_routes(self)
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
            c::uws_h2_app_route(self, kind, &UsIoVec::new(pattern), cb::<U, H>, data.cast())
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// extern "C"
// ──────────────────────────────────────────────────────────────────────────

mod c {
    use super::*;

    unsafe extern "C" {
        pub(super) fn uws_h2_app_destroy(app: *mut App);
        pub(super) fn uws_h2_app_on_schedule_drain(
            app: &App,
            cb: extern "C" fn(app: &App, ctx: *mut c_void),
        );
        pub(super) safe fn uws_h2_app_drain(app: &App) -> bool;
        pub(super) safe fn uws_h2_app_clear_routes(app: Router<'_, App>);
        pub(super) safe fn uws_h2_app_route(
            app: Router<'_, App>,
            kind: RouteKind,
            pattern: &UsIoVec<'_>,
            handler: extern "C" fn(&Response, &Request, *mut c_void),
            user_data: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_state(res: &Response) -> State;
        pub(super) safe fn uws_h2_res_end(res: &Response, data: &UsIoVec, close: bool);
        pub(super) safe fn uws_h2_res_end_stream(res: &Response, close: bool);
        pub(super) safe fn uws_h2_res_force_close(res: &Response);
        pub(super) safe fn uws_h2_res_is_closed(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_request_body_ended(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_is_websocket_connect(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_can_accept_tunnel(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_accept_tunnel(res: &Response);
        pub(super) safe fn uws_h2_res_set_tunnel_deadline(res: &Response, seconds: u16);
        pub(super) safe fn uws_h2_res_cancel(res: &Response);
        pub(super) safe fn uws_h2_res_request_read(res: &Response);
        pub(super) safe fn uws_h2_res_write_tunnel_frame(
            res: &Response,
            head: &UsIoVec,
            payload: &UsIoVec,
        ) -> bool;
        // The handler may change the bytes that it gets.
        pub(super) safe fn uws_h2_res_on_tunnel_data(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut u8, usize, bool, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_try_end(
            res: &Response,
            data: &UsIoVec,
            total: usize,
            close: bool,
        ) -> bool;
        pub(super) safe fn uws_h2_res_accept_request_body(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_end_without_body(res: &Response);
        pub(super) safe fn uws_h2_res_grow_request_window(res: &Response);
        pub(super) safe fn uws_h2_res_pause(res: &Response);
        pub(super) safe fn uws_h2_res_resume(res: &Response);
        pub(super) safe fn uws_h2_res_write_status(res: &Response, data: &UsIoVec);
        pub(super) safe fn uws_h2_res_write_header(res: &Response, key: &UsIoVec, value: &UsIoVec);
        pub(super) safe fn uws_h2_res_write_header_int(res: &Response, key: &UsIoVec, v: u64);
        pub(super) safe fn uws_h2_res_flush_headers(res: &Response, immediate: bool);
        pub(super) safe fn uws_h2_res_write(
            res: &Response,
            data: &UsIoVec,
            written: &mut usize,
        ) -> bool;
        pub(super) safe fn uws_h2_res_has_responded(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_get_buffered_amount(res: &Response) -> u64;
        pub(super) safe fn uws_h2_res_reset_timeout(res: &Response);
        pub(super) safe fn uws_h2_res_timeout(res: &Response, seconds: u8);
        pub(super) safe fn uws_h2_res_end_sendfile(res: &Response, off: u64, close: bool);
        pub(super) safe fn uws_h2_res_on_writable(
            res: &Response,
            cb: Option<extern "C" fn(&Response, u64, *mut c_void) -> bool>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_clear_on_writable(res: &Response);
        pub(super) safe fn uws_h2_res_on_aborted(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_on_timeout(
            res: &Response,
            cb: Option<extern "C" fn(&Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_on_data(
            res: &Response,
            cb: Option<OnDataCallback<Response>>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_cork<'f>(
            res: &Response,
            ctx: CorkContext<'f>,
            callback: CorkCallback<'f>,
        );
        pub(super) safe fn uws_h2_res_socket(res: &Response) -> &us_socket_t;
    }
}
