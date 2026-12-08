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
use crate::{AnyResponse, SocketAddress, UsIoVec, thunk};
use bun_http_types::Method::Method;

pub use crate::h3::Request;

/// Names are in lower case, and `:authority` comes as `host`.
pub fn for_each_header<F: FnMut(&[u8], &[u8])>(request: &Request, mut handler: F) {
    extern "C" fn cb<F: FnMut(&[u8], &[u8])>(
        name: *const u8,
        name_len: usize,
        value: *const u8,
        value_len: usize,
        handler: *mut c_void,
    ) {
        // SAFETY: `handler` is the `F` below, and both slices last as long as the request.
        unsafe {
            (*handler.cast::<F>())(
                thunk::c_slice(name, name_len),
                thunk::c_slice(value, value_len),
            );
        }
    }
    c::uws_h2_req_for_each_header(request, cb::<F>, (&raw mut handler).cast());
}

// ──────────────────────────────────────────────────────────────────────────
// Response
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_ffi! { pub struct Response; }

impl Response {
    pub fn end(&mut self, data: &[u8], close_connection: bool) {
        // SAFETY: self is a live FFI handle; data ptr/len valid for read
        unsafe { c::uws_h2_res_end(self, data.as_ptr(), data.len(), close_connection) }
    }
    pub(crate) fn try_end(&mut self, data: &[u8], total: usize, close_connection: bool) -> bool {
        // SAFETY: self is a live FFI handle; data ptr/len valid for read
        unsafe { c::uws_h2_res_try_end(self, data.as_ptr(), data.len(), total, close_connection) }
    }
    pub(crate) fn accept_request_body(&mut self) -> bool {
        c::uws_h2_res_accept_request_body(self)
    }
    pub fn end_without_body(&mut self, _close_connection: bool) {
        c::uws_h2_res_end_without_body(self)
    }
    pub(crate) fn end_stream(&mut self, close_connection: bool) {
        c::uws_h2_res_end_stream(self, close_connection)
    }
    pub(crate) fn end_send_file(&mut self, write_offset: u64, close_connection: bool) {
        c::uws_h2_res_end_sendfile(self, write_offset, close_connection)
    }
    /// Streams share a connection; the TCP close-when-idle gate has no per-stream equivalent.
    pub(crate) fn close_if_done_and_marked(&mut self) {}
    pub(crate) fn write(&mut self, data: &[u8]) -> WriteResult {
        let mut len: usize = data.len();
        // SAFETY: self is a live FFI handle; data ptr valid for read; len out-ptr is a valid local
        if unsafe { c::uws_h2_res_write(self, data.as_ptr(), &raw mut len) } {
            WriteResult::WantMore(len)
        } else {
            WriteResult::Backpressure(len)
        }
    }
    pub(crate) fn try_write_body(&mut self, data: &[u8], _is_first: bool) -> usize {
        // node:http (the only caller) never reaches HTTP/2; fall through to
        // the copying write for AnyResponse dispatch parity.
        let _ = self.write(data);
        data.len()
    }
    pub(crate) fn spill_body(&mut self, data: &[u8]) {
        let _ = self.write(data);
    }
    pub fn write_status(&mut self, status: &[u8]) {
        // SAFETY: self is a live FFI handle; status ptr/len valid for read
        unsafe { c::uws_h2_res_write_status(self, status.as_ptr(), status.len()) }
    }
    pub fn write_header(&mut self, key: &[u8], value: &[u8]) {
        // SAFETY: self is a live FFI handle; key/value ptr+len valid for read
        unsafe {
            c::uws_h2_res_write_header(self, key.as_ptr(), key.len(), value.as_ptr(), value.len())
        }
    }
    /// Sent when the response ends.
    pub fn write_trailer(&mut self, key: &[u8], value: &[u8]) {
        // SAFETY: self is a live FFI handle; key/value ptr+len valid for read
        unsafe {
            c::uws_h2_res_write_trailer(self, key.as_ptr(), key.len(), value.as_ptr(), value.len())
        }
    }
    pub(crate) fn write_header_int(&mut self, key: &[u8], value: u64) {
        // SAFETY: self is a live FFI handle; key ptr/len valid for read
        unsafe { c::uws_h2_res_write_header_int(self, key.as_ptr(), key.len(), value) }
    }
    pub(crate) fn write_informational(&mut self, _data: &[u8]) {
        // node:http (the only caller) never reaches HTTP/2; kept for AnyResponse dispatch parity.
    }
    pub(crate) fn flush_headers(&mut self, immediate: bool) {
        c::uws_h2_res_flush_headers(self, immediate)
    }
    /// The handler started consuming the request body: widen this stream's
    /// receive window from the small initial value.
    pub fn grow_request_window(&mut self) {
        c::uws_h2_res_grow_request_window(self)
    }
    /// For a handler that has a limit of its own.
    pub fn accept_request_body_of_any_size(&mut self, request: &Request) {
        c::uws_h2_res_accept_request_body_of_any_size(self, request)
    }
    pub fn omit_date_header(&mut self) {
        c::uws_h2_res_omit_date_header(self)
    }
    /// `pause` or `resume`, with the idle timeout left running.
    pub fn hold_request_window(&mut self, hold: bool) {
        c::uws_h2_res_hold_request_window(self, hold)
    }
    pub(crate) fn pause(&mut self) {
        c::uws_h2_res_pause(self)
    }
    pub(crate) fn resume(&mut self) {
        c::uws_h2_res_resume(self)
    }
    pub(crate) fn timeout(&mut self, seconds: u8) {
        c::uws_h2_res_timeout(self, seconds)
    }
    pub(crate) fn reset_timeout(&mut self) {
        c::uws_h2_res_reset_timeout(self)
    }
    pub(crate) fn get_buffered_amount(&mut self) -> u64 {
        c::uws_h2_res_get_buffered_amount(self)
    }
    pub(crate) fn has_responded(&mut self) -> bool {
        c::uws_h2_res_has_responded(self)
    }
    pub(crate) fn state(&mut self) -> State {
        c::uws_h2_res_state(self)
    }
    pub(crate) fn should_close_connection(&mut self) -> bool {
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
        let len = c::uws_h2_res_get_remote_address_info(self, &mut ip_ptr, &mut port, &mut is_ipv6);
        if len == 0 {
            return None;
        }
        // SAFETY: uws returns a pointer+len pair valid until the next address lookup
        // on this thread; copied before returning.
        let ip = unsafe { bun_core::ffi::slice(ip_ptr, len) };
        Some(SocketAddress::new(ip, port, is_ipv6))
    }
    pub(crate) fn force_close(&mut self) {
        c::uws_h2_res_force_close(self)
    }

    pub(crate) fn on_writable<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, u64, AnyResponse) -> bool + Copy + 'static,
    {
        c::uws_h2_res_on_writable(self, Some(on_writable_thunk::<_, Self, UD, H>), ud.cast())
    }
    pub(crate) fn clear_on_writable(&mut self) {
        c::uws_h2_res_clear_on_writable(self)
    }
    pub(crate) fn on_aborted<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h2_res_on_aborted(
            self,
            Some(on_aborted_or_timeout_thunk::<_, Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_aborted(&mut self) {
        c::uws_h2_res_on_aborted(self, None, ptr::null_mut())
    }
    pub fn on_timeout<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        c::uws_h2_res_on_timeout(
            self,
            Some(on_aborted_or_timeout_thunk::<_, Self, UD, H>),
            ud.cast(),
        )
    }
    pub(crate) fn clear_timeout(&mut self) {
        c::uws_h2_res_on_timeout(self, None, ptr::null_mut())
    }
    pub(crate) fn on_data<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        c::uws_h2_res_on_data(self, Some(on_data_thunk::<_, Self, UD, H>()), ud.cast())
    }
    pub(crate) fn clear_on_data(&mut self) {
        c::uws_h2_res_on_data(self, None, ptr::null_mut())
    }
    pub(crate) fn corked<F: FnOnce()>(&mut self, f: F) {
        CorkContext::with(f, |ctx, callback| c::uws_h2_res_cork(self, ctx, callback))
    }
    pub(crate) fn run_corked_with_type<UD>(&mut self, handler: fn(&UD), ud: &UD) {
        self.corked(move || handler(ud))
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
    type Response<'a> = &'a mut Response;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, _handler: H)
    where
        H: Fn(*mut U, &Request, &mut Response) + Copy + 'static,
    {
        extern "C" fn cb<U, H>(res: &mut Response, req: &Request, data: *mut c_void)
        where
            H: Fn(*mut U, &Request, &mut Response) + Copy + 'static,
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

    // Opaque handles in this module are `#[repr(C)]` with a zero-sized `UnsafeCell`,
    // so `&T`/`&mut T` are ABI-identical to a non-null pointer. Shims whose
    // only pointer arg is the opaque handle (plus value types) are `safe fn`.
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
            handler: extern "C" fn(&mut Response, &Request, *mut c_void),
            user_data: *mut c_void,
        );
        pub(super) safe fn uws_h2_req_for_each_header(
            req: &Request,
            cb: unsafe extern "C" fn(*const u8, usize, *const u8, usize, *mut c_void),
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_state(res: &mut Response) -> State;
        pub(super) fn uws_h2_res_end(res: *mut Response, p: *const u8, n: usize, close: bool);
        pub(super) safe fn uws_h2_res_end_stream(res: &mut Response, close: bool);
        pub(super) safe fn uws_h2_res_force_close(res: &mut Response);
        pub(super) safe fn uws_h2_res_is_closed(res: &Response) -> bool;
        pub(super) safe fn uws_h2_res_request_body_ended(res: &Response) -> bool;
        pub(super) fn uws_h2_res_try_end(
            res: *mut Response,
            p: *const u8,
            n: usize,
            total: usize,
            close: bool,
        ) -> bool;
        pub(super) safe fn uws_h2_res_accept_request_body(res: &mut Response) -> bool;
        pub(super) safe fn uws_h2_res_end_without_body(res: &mut Response);
        pub(super) safe fn uws_h2_res_grow_request_window(res: &mut Response);
        pub(super) safe fn uws_h2_res_hold_request_window(res: &mut Response, hold: bool);
        pub(super) safe fn uws_h2_res_accept_request_body_of_any_size(
            res: &mut Response,
            req: &Request,
        );
        pub(super) safe fn uws_h2_res_omit_date_header(res: &mut Response);
        pub(super) safe fn uws_h2_res_pause(res: &mut Response);
        pub(super) safe fn uws_h2_res_resume(res: &mut Response);
        pub(super) fn uws_h2_res_write_status(res: *mut Response, p: *const u8, n: usize);
        pub(super) fn uws_h2_res_write_header(
            res: *mut Response,
            kp: *const u8,
            kn: usize,
            vp: *const u8,
            vn: usize,
        );
        pub(super) fn uws_h2_res_write_trailer(
            res: *mut Response,
            kp: *const u8,
            kn: usize,
            vp: *const u8,
            vn: usize,
        );
        pub(super) fn uws_h2_res_write_header_int(
            res: *mut Response,
            kp: *const u8,
            kn: usize,
            v: u64,
        );
        pub(super) safe fn uws_h2_res_flush_headers(res: &mut Response, immediate: bool);
        pub(super) fn uws_h2_res_write(res: *mut Response, p: *const u8, len: *mut usize) -> bool;
        pub(super) safe fn uws_h2_res_has_responded(res: &mut Response) -> bool;
        pub(super) safe fn uws_h2_res_get_buffered_amount(res: &mut Response) -> u64;
        pub(super) safe fn uws_h2_res_reset_timeout(res: &mut Response);
        pub(super) safe fn uws_h2_res_timeout(res: &mut Response, seconds: u8);
        pub(super) safe fn uws_h2_res_end_sendfile(res: &mut Response, off: u64, close: bool);
        // safe: `&mut Response` is ABI-identical to a non-null `*mut`;
        // `cb`/`ud` are stored opaquely (never dereferenced by the C++ shim
        // itself) — no preconditions on this call. Mirrors `uws_res_on_*`.
        pub(super) safe fn uws_h2_res_on_writable(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, u64, *mut c_void) -> bool>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_clear_on_writable(res: &mut Response);
        pub(super) safe fn uws_h2_res_on_aborted(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_on_timeout(
            res: &mut Response,
            cb: Option<extern "C" fn(&mut Response, *mut c_void)>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_on_data(
            res: &mut Response,
            cb: Option<OnDataCallback<Response>>,
            ud: *mut c_void,
        );
        pub(super) safe fn uws_h2_res_cork<'f>(
            res: &mut Response,
            ctx: CorkContext<'f>,
            callback: CorkCallback<'f>,
        );
        // Out-params are `&mut` (non-null, valid for write); the C shim only
        // stores into them and returns a length — no read-through precondition.
        pub(super) safe fn uws_h2_res_get_remote_address_info(
            res: &mut Response,
            ip: &mut *const u8,
            port: &mut i32,
            is_ipv6: &mut bool,
        ) -> usize;
    }
}
