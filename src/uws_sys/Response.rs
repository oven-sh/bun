//! Rust wrapper around `uws::Response<bool isSSL>` from µWebSockets.
//!
//! This provides a type-safe Rust interface to the underlying C++ `uws::Response` template.
//! The `SSL` const parameter determines whether this wraps `uws::Response<true>` (SSL/TLS)
//! or `uws::Response<false>` (plain HTTP).
//!
//! The wrapper:
//! - Uses opaque types to hide the C++ implementation details
//! - Provides compile-time SSL/TLS specialization via the `SSL` const parameter
//! - Maintains zero-cost abstractions over the underlying µWebSockets API

use core::any::Any;
use core::cell::Cell;
use core::ffi::c_void;
use core::marker::PhantomData;
use core::net::SocketAddr;

use bun_http1::request::RequestParser;

use crate::stream_web_socket::StreamWebSocket;
use crate::thunk;
use crate::web_socket::AsyncSocket;
use crate::web_socket::WebSocketUpgradeContext;
use crate::{UsIoVec, us_socket_t};
use bun_core::Fd;
use bun_core::ip_address::IpText;

// ─── Forward-declared opaques (cycle-break: were `bun_uws::*`, tier > 0) ───
/// Remote socket address, with the IP address stored inline as text.
///
/// Canonical definition moved down from `bun_uws`.
/// Higher tiers (`bun_uws`, `bun_runtime`) re-export this as
/// `pub use bun_uws_sys::SocketAddress;`.
pub struct SocketAddress {
    ip: IpText,
    pub port: i32,
    pub is_ipv6: bool,
}

impl From<SocketAddr> for SocketAddress {
    fn from(address: SocketAddr) -> Self {
        SocketAddress {
            ip: IpText::new(address.ip()),
            port: address.port().into(),
            is_ipv6: address.is_ipv6(),
        }
    }
}

impl SocketAddress {
    pub fn ip(&self) -> &[u8] {
        &self.ip
    }

    pub fn is_loopback(&self) -> bool {
        let ip = self.ip();
        // IPv4 loopback addresses
        if ip.starts_with(b"127.") {
            return true;
        }
        // IPv6 loopback addresses
        if ip.starts_with(b"::ffff:127.") || ip == b"::1" || ip == b"0:0:0:0:0:0:0:1" {
            return true;
        }
        false
    }
}

/// `uWS::HttpResponse<SSL>`, represented by its socket, which may already be closed but has not been upgraded.
#[repr(transparent)]
pub struct Response<const SSL: bool>(AsyncSocket);

/// Layout-compatible with `uws_http1_res_t` in libuwsockets.cpp: the `SSL` flag and the socket of the response.
#[repr(C)]
pub(crate) struct Http1Response<'a>(bool, &'a us_socket_t);

impl<const SSL: bool> Response<SSL> {
    pub(crate) fn as_http1(&self) -> Http1Response<'_> {
        Http1Response(SSL, &self.0)
    }

    #[inline]
    pub(crate) fn socket(&self) -> &AsyncSocket {
        &self.0
    }

    pub fn end(&self, data: &[u8], close_connection: bool) {
        c::uws_res_end(&self.as_http1(), &UsIoVec::new(data), close_connection)
    }

    pub(crate) fn try_end(&self, data: &[u8], total: usize, close_: bool) -> bool {
        c::uws_res_try_end(&self.as_http1(), &UsIoVec::new(data), total, close_)
    }

    pub(crate) fn is_connect_request(&self) -> bool {
        c::uws_res_is_connect_request(&self.as_http1())
    }

    fn take_request_trailers(&self) -> Vec<u8> {
        let parser = c::uws_res_get_parser(&self.as_http1());
        // SAFETY: null once closed or upgraded. http1.rs does not borrow it while a handler runs.
        unsafe { parser.cast::<RequestParser>().as_mut() }
            .map_or_else(Vec::new, RequestParser::take_trailers)
    }

    pub(crate) fn flush_headers(&self, flush_immediately: bool) {
        c::uws_res_flush_headers(&self.as_http1(), flush_immediately)
    }

    pub(crate) fn is_corked(&self) -> bool {
        c::uws_res_is_corked(&self.as_http1())
    }

    pub(crate) fn state(&self) -> State {
        c::uws_res_state(&self.as_http1())
    }

    pub fn should_close_connection(&self) -> bool {
        self.state().is_http_connection_close()
    }

    /// Valid after the close callback: uSockets frees a closed socket only when the tick ends.
    pub(crate) fn is_closed(&self) -> bool {
        self.socket().is_closed()
    }

    /// False if the socket is closed or already sent its FIN / close_notify. `upgrade()` returns
    /// false for those.
    pub(crate) fn can_upgrade(&self) -> bool {
        let socket = self.socket();
        !socket.is_closed() && !socket.is_shutdown()
    }

    pub(crate) fn prepare_for_sendfile(&self) {
        c::uws_res_prepare_for_sendfile(&self.as_http1())
    }

    pub(crate) fn uncork(&self) {
        c::uws_res_uncork(&self.as_http1())
    }

    /// Sends what the cork buffer holds for this socket. The socket stays corked.
    pub fn send_corked(&self) {
        c::uws_res_send_corked(&self.as_http1())
    }

    /// Marks the response in flight as one that user JavaScript produces. It is sent when it completes.
    pub fn send_when_complete(&self) {
        c::uws_res_send_when_complete(&self.as_http1())
    }

    /// Defers the close to the end of the read uws is parsing. False: not parsing, the caller closes now. `drop_corked`: what waits in the cork buffer isn't sent.
    pub fn close_after_message_if_parsing(&self, drop_corked: bool) -> bool {
        c::uws_res_close_after_message_if_parsing(&self.as_http1(), drop_corked)
    }

    /// Removes the handlers that were attached with `user_data`. See `HttpResponse::clearHandlersOf`.
    pub(crate) fn clear_handlers_of(&self, user_data: *mut c_void) {
        c::uws_res_clear_handlers_of(&self.as_http1(), user_data)
    }

    pub(crate) fn pause(&self) {
        c::uws_res_pause(&self.as_http1())
    }

    pub(crate) fn resume(&self) {
        c::uws_res_resume(&self.as_http1())
    }

    pub(crate) fn is_paused(&self) -> bool {
        c::uws_res_is_paused(&self.as_http1())
    }

    pub(crate) fn write_informational(&self, data: &[u8]) {
        c::uws_res_write_informational(&self.as_http1(), &UsIoVec::new(data))
    }

    pub fn write_status(&self, status: &[u8]) {
        c::uws_res_write_status(&self.as_http1(), &UsIoVec::new(status))
    }

    pub fn write_header(&self, key: &[u8], value: &[u8]) {
        c::uws_res_write_header(&self.as_http1(), &UsIoVec::new(key), &UsIoVec::new(value))
    }

    pub fn write_header_int(&self, key: &[u8], value: u64) {
        c::uws_res_write_header_int(&self.as_http1(), &UsIoVec::new(key), value)
    }

    pub fn end_without_body(&self, close_connection: bool) {
        c::uws_res_end_without_body(&self.as_http1(), close_connection)
    }

    pub(crate) fn accept_request_body(&self) -> bool {
        c::uws_res_accept_request_body(&self.as_http1())
    }

    pub(crate) fn end_head_of_stream(&self, close_connection: bool) {
        c::uws_res_end_head_of_stream(&self.as_http1(), close_connection)
    }

    pub(crate) fn abandon(&self) {
        c::uws_res_abandon(&self.as_http1())
    }

    pub(crate) fn end_send_file(&self, write_offset: u64, close_connection: bool) {
        c::uws_res_end_sendfile(&self.as_http1(), write_offset, close_connection)
    }

    /// Completion gate for end paths that bypass `internalEnd` (the sendfile
    /// path): closes the socket when the connection is marked to close, the
    /// response is complete, and every outgoing byte has been flushed.
    pub(crate) fn close_if_done_and_marked(&self) {
        c::uws_res_close_if_done_and_marked(&self.as_http1())
    }

    pub(crate) fn timeout(&self, seconds: u8) {
        c::uws_res_timeout(&self.as_http1(), seconds)
    }

    pub(crate) fn reset_timeout(&self) {
        c::uws_res_reset_timeout(&self.as_http1())
    }

    pub(crate) fn suspend_timeout(&self) {
        self.socket().set_timeout(0);
    }

    pub(crate) fn get_buffered_amount(&self) -> u64 {
        c::uws_res_get_buffered_amount(&self.as_http1())
    }

    /// `get_buffered_amount() == 0` and, for TLS, no ciphertext batch tail left in userspace.
    pub(crate) fn has_fully_drained(&self) -> bool {
        c::uws_res_has_fully_drained(&self.as_http1())
    }

    pub(crate) fn write(&self, data: &[u8]) -> WriteResult {
        let mut len = 0;
        match c::uws_res_write(&self.as_http1(), &UsIoVec::new(data), &mut len) {
            true => WriteResult::WantMore(len),
            false => WriteResult::Backpressure(len),
        }
    }

    /// Write body bytes without copying the unwritten tail into uWS backpressure.
    /// Returns the number of body bytes accepted. See `HttpResponse::tryWriteBody`.
    pub(crate) fn try_write_body(&self, data: &[u8], is_first: bool) -> usize {
        c::uws_res_try_write_body(&self.as_http1(), &UsIoVec::new(data), is_first)
    }

    /// Copy the body tail into the uWS backpressure buffer and close out the
    /// chunk framing. See `HttpResponse::spillBodyTail`.
    pub(crate) fn spill_body(&self, data: &[u8]) {
        c::uws_res_spill_body(&self.as_http1(), &UsIoVec::new(data))
    }

    pub(crate) fn has_responded(&self) -> bool {
        c::uws_res_has_responded(&self.as_http1())
    }

    /// Sets `HTTP_FIXED_LENGTH_FILE_BODY`. See `HttpResponseData.h`.
    pub(crate) fn mark_fixed_length_file_body(&self) {
        c::uws_res_mark_fixed_length_file_body(&self.as_http1())
    }

    pub(crate) fn get_native_handle(&self) -> Fd {
        #[cfg(windows)]
        {
            // on windows uSockets exposes SOCKET (uintptr-sized) as a pointer
            // value; tag kind=system via `from_system` (masks bit 63) so
            // `INVALID_SOCKET` (~0) doesn't decode as kind=crt.
            return Fd::from_system(
                c::uws_res_get_native_handle(&self.as_http1()) as *mut core::ffi::c_void
            );
        }
        #[cfg(not(windows))]
        {
            Fd::from_native(
                i32::try_from(c::uws_res_get_native_handle(&self.as_http1()) as usize).unwrap(),
            )
        }
    }

    pub fn get_remote_socket_info(&self) -> Option<SocketAddress> {
        self.socket().remote_endpoint().map(Into::into)
    }

    /// Register an on-writable callback.
    ///
    /// `H` must be a
    /// zero-sized type (function item or capture-less closure): the trampoline
    /// is monomorphized over `H` and conjures the ZST inside, so the user
    /// handler is baked in with no runtime storage.
    /// `H` receives `*mut U`, never `&mut U`: a handler can re-enter code that accesses the same `U`.
    pub(crate) fn on_writable<U, H>(&self, _handler: H, user_data: *mut U)
    where
        H: Fn(*mut U, u64, AnyResponse) -> bool + Copy + 'static,
    {
        c::uws_res_on_writable(
            &self.as_http1(),
            Some(on_writable_thunk::<TLSResponse, U, H>),
            Some(on_writable_thunk::<TCPResponse, U, H>),
            user_data.cast(),
        );
    }

    pub(crate) fn clear_on_writable(&self) {
        c::uws_res_clear_on_writable(&self.as_http1())
    }

    pub(crate) fn on_aborted<U, H>(&self, _handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse) + Copy + 'static,
    {
        c::uws_res_on_aborted(
            &self.as_http1(),
            Some(on_aborted_or_timeout_thunk::<TLSResponse, U, H>),
            Some(on_aborted_or_timeout_thunk::<TCPResponse, U, H>),
            optional_data.cast(),
        );
    }

    pub(crate) fn clear_aborted(&self) {
        c::uws_res_on_aborted(&self.as_http1(), None, None, core::ptr::null_mut())
    }

    pub fn on_timeout<U, H>(&self, _handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse) + Copy + 'static,
    {
        c::uws_res_on_timeout(
            &self.as_http1(),
            Some(on_aborted_or_timeout_thunk::<TLSResponse, U, H>),
            Some(on_aborted_or_timeout_thunk::<TCPResponse, U, H>),
            optional_data.cast(),
        );
    }

    pub(crate) fn clear_timeout(&self) {
        c::uws_res_on_timeout(&self.as_http1(), None, None, core::ptr::null_mut())
    }

    pub(crate) fn clear_on_data(&self) {
        c::uws_res_on_data(&self.as_http1(), None, None, core::ptr::null_mut())
    }

    pub fn on_data<U, H>(&self, _handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        c::uws_res_on_data(
            &self.as_http1(),
            Some(on_data_thunk::<TLSResponse, U, H>()),
            Some(on_data_thunk::<TCPResponse, U, H>()),
            optional_data.cast(),
        );
    }

    pub(crate) fn end_stream(&self, close_connection: bool) {
        c::uws_res_end_stream(&self.as_http1(), close_connection)
    }

    /// Run `handler` while the response is corked.
    pub(crate) fn corked<F: FnOnce()>(&self, f: F) {
        CorkContext::with(f, |ctx, callback| {
            c::uws_res_cork(&self.as_http1(), ctx, callback)
        })
    }

    pub(crate) fn run_corked_with_type<U>(&self, handler: fn(&U), data: &U) {
        self.corked(move || handler(data))
    }
}

// These thunks skip the handler when `user_data` is null.
pub(crate) extern "C" fn on_writable_thunk<R, U, H>(
    res: &R,
    offset: u64,
    user_data: *mut c_void,
) -> bool
where
    for<'a> AnyResponse<'a>: From<&'a R>,
    H: Fn(*mut U, u64, AnyResponse) -> bool + Copy + 'static,
{
    user_data.is_null() || thunk::zst::<H>()(user_data.cast(), offset, res.into())
}

pub(crate) extern "C" fn on_aborted_or_timeout_thunk<R, U, H>(res: &R, user_data: *mut c_void)
where
    for<'a> AnyResponse<'a>: From<&'a R>,
    H: Fn(*mut U, AnyResponse) + Copy + 'static,
{
    if !user_data.is_null() {
        thunk::zst::<H>()(user_data.cast(), res.into())
    }
}

pub(crate) type OnDataCallback<R> = unsafe extern "C" fn(&R, *const u8, usize, bool, *mut c_void);

pub(crate) fn on_data_thunk<R, U, H>() -> OnDataCallback<R>
where
    for<'a> AnyResponse<'a>: From<&'a R>,
    H: Fn(*mut U, AnyResponse, &[u8], bool) + Copy + 'static,
{
    extern "C" fn handle<R, U, H>(
        res: &R,
        chunk_ptr: *const u8,
        len: usize,
        last: bool,
        user_data: *mut c_void,
    ) where
        for<'a> AnyResponse<'a>: From<&'a R>,
        H: Fn(*mut U, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        if !user_data.is_null() {
            // SAFETY: uWS callback contract — `chunk_ptr[..len]` is valid for the call.
            let chunk = unsafe { thunk::c_slice(chunk_ptr, len) };
            thunk::zst::<H>()(user_data.cast(), res.into(), chunk, last)
        }
    }
    handle::<R, U, H>
}

/// A type-erased pointer to the closure that `cork` runs. A unique, invariant `'f` pairs it with its `CorkCallback`.
#[repr(transparent)]
pub(crate) struct CorkContext<'f>(*mut c_void, PhantomData<Cell<&'f ()>>);

pub(crate) type CorkCallback<'f> = extern "C" fn(CorkContext<'f>);

impl CorkContext<'_> {
    pub(crate) fn with<F: FnOnce()>(
        f: F,
        cork: impl for<'f> FnOnce(CorkContext<'f>, CorkCallback<'f>),
    ) {
        extern "C" fn callback<F: FnOnce()>(ctx: CorkContext<'_>) {
            // SAFETY: this function is only exposed as the `CorkCallback<'f>` of the context created below, and
            // a call consumes that context.
            let f = unsafe { ctx.0.cast::<F>().read() };
            f();
        }
        let mut f = core::mem::ManuallyDrop::new(f);
        cork(CorkContext((&raw mut f).cast(), PhantomData), callback::<F>)
    }
}

type TCPResponse = Response<false>;
type TLSResponse = Response<true>;

/// Script can free an HTTP/2 or HTTP/3 stream: after script has run, read the response again from where it is stored.
#[derive(Clone, Copy)]
pub enum AnyResponse<'a> {
    SSL(&'a TLSResponse),
    TCP(&'a TCPResponse),
    H3(&'a H3Response),
    H2(&'a H2Response),
}

impl PartialEq for AnyResponse<'_> {
    fn eq(&self, other: &Self) -> bool {
        self.as_ptr() == other.as_ptr()
    }
}

/// Mirrors `UWSResponseKind` in headers-handwritten.h.
#[repr(i32)]
enum Kind {
    Tcp = 0,
    Ssl = 1,
    H2 = 2,
    H3 = 3,
}

/// A unique, invariant `'r` pairs the kind with the `ErasedResponse` of the same `with_erased` call.
#[repr(transparent)]
pub struct ResponseKind<'r>(Kind, PhantomData<Cell<&'r ()>>);

#[repr(transparent)]
pub struct ErasedResponse<'r>(*mut c_void, PhantomData<Cell<&'r ()>>);

/// A response with an erased lifetime. A cell can drop it through `&self` while a result of `get` is still live.
pub struct StoredResponse(AnyResponse<'static>);

impl StoredResponse {
    /// SAFETY: no method is called on a result of `get` after uWS has freed `res`, its socket or its
    /// app, or has upgraded `res`.
    pub unsafe fn new(res: AnyResponse<'_>) -> Self {
        // SAFETY: fn contract. `get` shortens the lifetime to that of `&self`.
        Self(unsafe { core::mem::transmute::<AnyResponse<'_>, AnyResponse<'static>>(res) })
    }

    pub fn get(&self) -> AnyResponse<'_> {
        self.0
    }
}

/// A `StoredResponse` that can be cleared through `&self`, even while a result of `get` is still live.
pub struct ResponseCell(Cell<Option<AnyResponse<'static>>>);

impl ResponseCell {
    pub fn new(StoredResponse(res): StoredResponse) -> Self {
        Self(Cell::new(Some(res)))
    }

    pub fn get(&self) -> Option<AnyResponse<'_>> {
        self.0.get()
    }

    pub fn clear(&self) {
        self.0.set(None);
    }
}

// Helper: dispatch to the underlying response, calling the same-named method on each variant.
macro_rules! any_dispatch {
    ($self:expr, |$r:ident| $body:expr) => {
        match $self {
            AnyResponse::SSL($r) => $body,
            AnyResponse::TCP($r) => $body,
            AnyResponse::H3($r) => $body,
            AnyResponse::H2($r) => $body,
        }
    };
}

impl<'a> AnyResponse<'a> {
    pub fn assert_http1<const SSL: bool>(self) -> &'a Response<SSL> {
        let r: &dyn Any = match self {
            AnyResponse::SSL(r) if SSL => r,
            AnyResponse::TCP(r) if !SSL => r,
            _ => unreachable!(),
        };
        r.downcast_ref().unwrap()
    }

    /// Calls `on_writable` once the socket takes more, and arms the idle timeout for the wait. For sendfile, which is plain HTTP/1 only.
    pub fn request_writable(self) {
        if let AnyResponse::TCP(r) = self {
            c::uws_res_request_writable(r)
        }
    }

    /// See `Response::mark_fixed_length_file_body`. An H2 or H3 stream keeps sending after the peer ends its side.
    pub fn mark_fixed_length_file_body(self) {
        match self {
            AnyResponse::SSL(r) => r.mark_fixed_length_file_body(),
            AnyResponse::TCP(r) => r.mark_fixed_length_file_body(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    pub fn end_send_file(self, write_offset: u64, close_connection: bool) {
        any_dispatch!(self, |r| r.end_send_file(write_offset, close_connection))
    }

    /// Completion gate for end paths that bypass `internalEnd` (the sendfile
    /// path); see `Response::close_if_done_and_marked`.
    pub fn close_if_done_and_marked(self) {
        any_dispatch!(self, |r| r.close_if_done_and_marked())
    }

    pub fn socket(self) -> *mut us_socket_t {
        match self {
            AnyResponse::H3(_) | AnyResponse::H2(_) => {
                panic!("socket() is only available for HTTP/1 responses")
            }
            AnyResponse::SSL(Response(socket)) | AnyResponse::TCP(Response(socket)) => {
                socket.as_mut_ptr()
            }
        }
    }

    /// The handle with its variant erased, for the C++ shims that take the response as `void*`.
    #[inline]
    pub fn as_ptr(self) -> *mut c_void {
        any_dispatch!(self, |r| std::ptr::from_ref(r).cast_mut().cast())
    }

    pub fn with_erased<R>(
        self,
        f: impl for<'r> FnOnce(ResponseKind<'r>, ErasedResponse<'r>) -> R,
    ) -> R {
        let kind = match self {
            AnyResponse::TCP(_) => Kind::Tcp,
            AnyResponse::SSL(_) => Kind::Ssl,
            AnyResponse::H2(_) => Kind::H2,
            AnyResponse::H3(_) => Kind::H3,
        };
        let res = ErasedResponse(self.as_ptr(), PhantomData);
        f(ResponseKind(kind, PhantomData), res)
    }

    pub fn get_remote_socket_info(self) -> Option<SocketAddress> {
        any_dispatch!(self, |r| r.get_remote_socket_info())
    }

    pub fn flush_headers(self, flush_immediately: bool) {
        any_dispatch!(self, |r| r.flush_headers(flush_immediately))
    }

    /// Ends the header section of a live HTTP/1 response whose body has sent nothing yet.
    pub fn commit_head(self) {
        // HTTP/2 and HTTP/3 send HEADERS with the first DATA frame.
        if matches!(self, AnyResponse::H3(_) | AnyResponse::H2(_)) {
            return;
        }
        let open_head = State::HTTP_STATUS_CALLED | State::HTTP_RESPONSE_PENDING;
        // A `try_end` parked on backpressure sets only END_CALLED, and its head is out too.
        let head_is_out = State::HTTP_WRITE_CALLED | State::HTTP_END_CALLED;
        if self.state().bits() & (open_head | head_is_out).bits() != open_head.bits() {
            return;
        }
        self.corked(|| self.flush_headers(false));
    }

    pub fn is_corked(self) -> bool {
        any_dispatch!(self, |r| r.is_corked())
    }

    pub fn uncork(self) {
        any_dispatch!(self, |r| r.uncork())
    }

    /// See `Response::send_corked`. H2 and H3 have no cork buffer.
    pub fn send_corked(self) {
        match self {
            AnyResponse::SSL(r) => r.send_corked(),
            AnyResponse::TCP(r) => r.send_corked(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    /// See `Response::send_when_complete`. HTTP/1 only.
    pub fn send_when_complete(self) {
        match self {
            AnyResponse::SSL(r) => r.send_when_complete(),
            AnyResponse::TCP(r) => r.send_when_complete(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    /// HTTP/2: END_STREAM on the HEADERS frame, or `content-length: 0`. A QUIC FIN is only seen by a read after dispatch.
    pub fn request_body_ended(self) -> bool {
        match self {
            AnyResponse::H2(r) => r.request_body_ended(),
            AnyResponse::SSL(_) | AnyResponse::TCP(_) | AnyResponse::H3(_) => false,
        }
    }

    /// The request is an Extended CONNECT for a WebSocket (RFC 8441 §4, RFC 9220 §3), which only [`Self::upgrade`] accepts.
    pub fn is_websocket_connect(self) -> bool {
        match self {
            AnyResponse::H2(r) => r.is_websocket_connect(),
            AnyResponse::H3(r) => r.is_websocket_connect(),
            AnyResponse::SSL(_) | AnyResponse::TCP(_) => false,
        }
    }

    pub fn get_buffered_amount(self) -> u64 {
        any_dispatch!(self, |r| r.get_buffered_amount())
    }

    /// H2 and H3 have no batch tail.
    pub fn has_fully_drained(self) -> bool {
        match self {
            AnyResponse::SSL(r) => r.has_fully_drained(),
            AnyResponse::TCP(r) => r.has_fully_drained(),
            AnyResponse::H3(r) => r.get_buffered_amount() == 0,
            AnyResponse::H2(r) => r.get_buffered_amount() == 0,
        }
    }

    pub fn write_informational(self, data: &[u8]) {
        any_dispatch!(self, |r| r.write_informational(data))
    }

    pub fn state(self) -> State {
        any_dispatch!(self, |r| r.state())
    }

    pub fn timeout(self, seconds: u8) {
        any_dispatch!(self, |r| r.timeout(seconds))
    }

    pub fn on_data<U: 'static, H>(self, handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        any_dispatch!(self, |r| r.on_data(handler, optional_data))
    }

    pub fn write_status(self, status: &[u8]) {
        any_dispatch!(self, |r| r.write_status(status))
    }

    pub fn write_header(self, key: &[u8], value: &[u8]) {
        any_dispatch!(self, |r| r.write_header(key, value))
    }

    pub fn write(self, data: &[u8]) -> WriteResult {
        any_dispatch!(self, |r| r.write(data))
    }

    pub fn try_write_body(self, data: &[u8], is_first: bool) -> usize {
        any_dispatch!(self, |r| r.try_write_body(data, is_first))
    }

    pub fn spill_body(self, data: &[u8]) {
        any_dispatch!(self, |r| r.spill_body(data))
    }

    pub fn end(self, data: &[u8], close_connection: bool) {
        any_dispatch!(self, |r| r.end(data, close_connection))
    }

    pub fn should_close_connection(self) -> bool {
        any_dispatch!(self, |r| r.should_close_connection())
    }

    /// See `Response::is_closed`; always `false` for HTTP/3 (see `h3::Response::is_closed`).
    pub fn is_closed(self) -> bool {
        any_dispatch!(self, |r| r.is_closed())
    }

    pub fn try_end(self, data: &[u8], total_size: usize, close_connection: bool) -> bool {
        any_dispatch!(self, |r| r.try_end(data, total_size, close_connection))
    }

    /// HTTP/2: widen the stream receive window once the body is wanted.
    pub fn grow_request_window(self) {
        if let AnyResponse::H2(r) = self {
            r.grow_request_window();
        }
    }
    /// Stops reading the request body. uWS keeps the socket paused until everyone who paused it has resumed it.
    pub fn pause(self) {
        any_dispatch!(self, |r| r.pause())
    }

    pub fn resume(self) {
        any_dispatch!(self, |r| r.resume())
    }

    /// Returns true between `pause()` and `resume()`. node:http only, so HTTP/1 only.
    pub fn is_paused(self) -> bool {
        match self {
            AnyResponse::SSL(r) => r.is_paused(),
            AnyResponse::TCP(r) => r.is_paused(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => false,
        }
    }

    pub fn write_header_int(self, key: &[u8], value: u64) {
        any_dispatch!(self, |r| r.write_header_int(key, value))
    }

    pub fn end_without_body(self, close_connection: bool) {
        any_dispatch!(self, |r| r.end_without_body(close_connection))
    }

    /// For a handler that can read the request body: `maxRequestBodySize` holds from here on. Returns false, with 413 sent, if the Content-Length is already over it.
    pub fn accept_request_body(self) -> bool {
        any_dispatch!(self, |r| r.accept_request_body())
    }

    /// Ends the response to a HEAD whose GET would stream its body: HTTP/1.1 says `Transfer-Encoding: chunked`, as that GET would.
    pub fn end_head_of_stream(self, close_connection: bool) {
        match self {
            AnyResponse::SSL(r) => r.end_head_of_stream(close_connection),
            AnyResponse::TCP(r) => r.end_head_of_stream(close_connection),
            AnyResponse::H3(_) | AnyResponse::H2(_) => self.end_without_body(close_connection),
        }
    }

    /// Marks the response ended without writing anything. HTTP/1 only: node:http's `destroy()` is the one caller.
    pub fn abandon(self) {
        match self {
            AnyResponse::SSL(r) => r.abandon(),
            AnyResponse::TCP(r) => r.abandon(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    /// HTTP/1 only: the handlers of an HTTP/2 or HTTP/3 stream belong to one response.
    pub fn clear_handlers_of<U>(self, user_data: *mut U) {
        match self {
            AnyResponse::SSL(r) => r.clear_handlers_of(user_data.cast()),
            AnyResponse::TCP(r) => r.clear_handlers_of(user_data.cast()),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    /// HTTP/1 only: an HTTP/2 or HTTP/3 stream has no socket read to finish.
    pub fn close_after_message_if_parsing(self, drop_corked: bool) -> bool {
        match self {
            AnyResponse::SSL(r) => r.close_after_message_if_parsing(drop_corked),
            AnyResponse::TCP(r) => r.close_after_message_if_parsing(drop_corked),
            AnyResponse::H3(_) | AnyResponse::H2(_) => false,
        }
    }

    pub fn force_close(self) {
        match self {
            AnyResponse::SSL(Response(socket)) | AnyResponse::TCP(Response(socket)) => {
                socket.close(crate::us_socket::CloseCode::failure);
            }
            AnyResponse::H3(r) => r.force_close(),
            AnyResponse::H2(r) => r.force_close(),
        }
    }

    pub fn get_native_handle(self) -> Fd {
        match self {
            AnyResponse::H3(_) | AnyResponse::H2(_) => bun_core::Fd::INVALID,
            AnyResponse::SSL(r) => r.get_native_handle(),
            AnyResponse::TCP(r) => r.get_native_handle(),
        }
    }

    pub fn prepare_for_sendfile(self) {
        any_dispatch!(self, |r| r.prepare_for_sendfile())
    }

    pub fn on_writable<U: 'static, H>(self, handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, u64, AnyResponse) -> bool + Copy + 'static,
    {
        any_dispatch!(self, |r| r.on_writable(handler, optional_data))
    }

    pub fn on_timeout<U: 'static, H>(self, handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse) + Copy + 'static,
    {
        any_dispatch!(self, |r| r.on_timeout(handler, optional_data))
    }

    pub fn on_aborted<U: 'static, H>(self, handler: H, optional_data: *mut U)
    where
        H: Fn(*mut U, AnyResponse) + Copy + 'static,
    {
        any_dispatch!(self, |r| r.on_aborted(handler, optional_data))
    }

    pub fn clear_aborted(self) {
        any_dispatch!(self, |r| r.clear_aborted())
    }

    pub fn clear_timeout(self) {
        any_dispatch!(self, |r| r.clear_timeout())
    }

    pub fn clear_on_writable(self) {
        any_dispatch!(self, |r| r.clear_on_writable())
    }

    pub fn has_responded(self) -> bool {
        any_dispatch!(self, |r| r.has_responded())
    }

    pub fn reset_timeout(self) {
        any_dispatch!(self, |r| r.reset_timeout())
    }

    /// Disarms an HTTP/1 connection's idle timer until the next write, for a response that waits on the server's own work (a bundle build).
    pub fn suspend_timeout(self) {
        match self {
            AnyResponse::SSL(r) => r.suspend_timeout(),
            AnyResponse::TCP(r) => r.suspend_timeout(),
            AnyResponse::H3(_) | AnyResponse::H2(_) => {}
        }
    }

    pub fn clear_on_data(self) {
        any_dispatch!(self, |r| r.clear_on_data())
    }

    pub fn is_connect_request(self) -> bool {
        any_dispatch!(self, |r| r.is_connect_request())
    }

    /// The trailer section that a `node:http` server received after the body.
    pub fn take_request_trailers(self) -> Vec<u8> {
        match self {
            AnyResponse::H3(_) | AnyResponse::H2(_) => Vec::new(),
            AnyResponse::SSL(r) => r.take_request_trailers(),
            AnyResponse::TCP(r) => r.take_request_trailers(),
        }
    }

    pub fn end_stream(self, close_connection: bool) {
        any_dispatch!(self, |r| r.end_stream(close_connection))
    }

    pub fn corked<F: FnOnce()>(self, f: F) {
        any_dispatch!(self, |r| r.corked(f))
    }

    pub fn run_corked_with_type<U>(self, handler: fn(&U), data: &U) {
        any_dispatch!(self, |r| r.run_corked_with_type(handler, data))
    }

    /// See `Response::can_upgrade`.
    pub fn can_upgrade(self) -> bool {
        match self {
            AnyResponse::H3(r) => r.can_upgrade(),
            AnyResponse::H2(r) => r.can_upgrade(),
            AnyResponse::SSL(r) => r.can_upgrade(),
            AnyResponse::TCP(r) => r.can_upgrade(),
        }
    }

    /// Returns false if the socket or the stream can't be upgraded (see `can_upgrade`). Nothing
    /// was written and the caller still owns `data`.
    ///
    /// A stream has no key, and `early_frames` is what its peer sent before this answer. A socket holds them itself.
    /// SAFETY: as `Response::upgrade`.
    pub unsafe fn upgrade<D>(
        self,
        data: *mut D,
        sec_web_socket_key: &[u8],
        sec_web_socket_protocol: &[u8],
        sec_web_socket_extensions: &[u8],
        ctx: &WebSocketUpgradeContext,
        early_frames: Vec<u8>,
    ) -> bool {
        // SAFETY: fn contract.
        unsafe {
            match self {
                AnyResponse::H3(r) => StreamWebSocket::upgrade(
                    r,
                    data.cast(),
                    sec_web_socket_protocol,
                    sec_web_socket_extensions,
                    ctx,
                    early_frames,
                ),
                AnyResponse::H2(r) => StreamWebSocket::upgrade(
                    r,
                    data.cast(),
                    sec_web_socket_protocol,
                    sec_web_socket_extensions,
                    ctx,
                    early_frames,
                ),
                AnyResponse::SSL(r) => r.upgrade(
                    data.cast(),
                    sec_web_socket_key,
                    sec_web_socket_protocol,
                    sec_web_socket_extensions,
                    ctx,
                ),
                AnyResponse::TCP(r) => r.upgrade(
                    data.cast(),
                    sec_web_socket_key,
                    sec_web_socket_protocol,
                    sec_web_socket_extensions,
                    ctx,
                ),
            }
        }
    }
}

impl<'a, const SSL: bool> From<&'a Response<SSL>> for AnyResponse<'a> {
    #[inline]
    fn from(r: &'a Response<SSL>) -> Self {
        let r: &dyn Any = r;
        if SSL {
            AnyResponse::SSL(r.downcast_ref().unwrap())
        } else {
            AnyResponse::TCP(r.downcast_ref().unwrap())
        }
    }
}
impl<'a> From<&'a H3Response> for AnyResponse<'a> {
    #[inline]
    fn from(r: &'a H3Response) -> Self {
        AnyResponse::H3(r)
    }
}
impl<'a> From<&'a H2Response> for AnyResponse<'a> {
    #[inline]
    fn from(r: &'a H2Response) -> Self {
        AnyResponse::H2(r)
    }
}

pub(crate) type H3Response = crate::h3::Response;
pub(crate) type H2Response = crate::h2::Response;

bitflags::bitflags! {
    /// Non-exhaustive bitset — values may carry
    /// unnamed bit combinations.
    /// Mirrors `uWS::HttpResponseData::state`. That word is wider than a byte —
    /// it also carries the response-framing and node:http bits above bit 7 — so
    /// this must stay `u32` even though only the bits below are named here.
    #[repr(transparent)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct State: u32 {
        const HTTP_STATUS_CALLED            = 1;
        const HTTP_WRITE_CALLED             = 2;
        const HTTP_END_CALLED               = 4;
        const HTTP_RESPONSE_PENDING         = 8;
        const HTTP_CONNECTION_CLOSE         = 16;
        const HTTP_REQUEST_BODY_TOO_LARGE   = 128;
        const HTTP_BODY_MASK                = 3 << 9;
        const HTTP_NODE_RECEIVED_FIN        = 1 << 15;
        const HTTP_NODE_CLOSE_AFTER_MESSAGE = 1 << 20;
        const HTTP_WROTE_CONNECTION_HEADER  = 1 << 27;
    }
}

impl State {
    #[inline]
    pub fn is_response_pending(self) -> bool {
        self.bits() & State::HTTP_RESPONSE_PENDING.bits() != 0
    }

    #[inline]
    pub fn is_request_body_too_large(self) -> bool {
        self.bits() & State::HTTP_REQUEST_BODY_TOO_LARGE.bits() != 0
    }

    #[inline]
    pub fn is_http_end_called(self) -> bool {
        self.bits() & State::HTTP_END_CALLED.bits() != 0
    }

    #[inline]
    pub fn is_http_write_called(self) -> bool {
        self.bits() & State::HTTP_WRITE_CALLED.bits() != 0
    }

    /// `HTTP_BODY_LENGTH`
    #[inline]
    pub fn is_body_counted_by_length(self) -> bool {
        !self.intersects(State::HTTP_BODY_MASK)
    }

    #[inline]
    pub fn is_http_status_called(self) -> bool {
        self.bits() & State::HTTP_STATUS_CALLED.bits() != 0
    }

    #[inline]
    pub fn is_http_connection_close(self) -> bool {
        self.bits() & State::HTTP_CONNECTION_CLOSE.bits() != 0
    }

    #[inline]
    pub fn wrote_connection_header(self) -> bool {
        self.contains(State::HTTP_WROTE_CONNECTION_HEADER)
    }

    #[inline]
    pub fn is_node_received_fin(self) -> bool {
        self.bits() & State::HTTP_NODE_RECEIVED_FIN.bits() != 0
    }

    /// uws closes this socket once the read it is parsing is delivered (see HttpResponseData.h).
    #[inline]
    pub fn is_node_close_after_message(self) -> bool {
        self.bits() & State::HTTP_NODE_CLOSE_AFTER_MESSAGE.bits() != 0
    }
}

pub enum WriteResult {
    WantMore(usize),
    Backpressure(usize),
}

mod c {
    use super::*;

    unsafe extern "C" {
        pub(super) safe fn uws_res_mark_fixed_length_file_body(res: &Http1Response);
        pub(super) safe fn uws_res_state(res: &Http1Response) -> State;
        pub(super) safe fn uws_res_get_parser(res: &Http1Response) -> *mut c_void;
        pub(super) safe fn uws_res_is_connect_request(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_uncork(res: &Http1Response);
        pub(super) safe fn uws_res_send_corked(res: &Http1Response);
        pub(super) safe fn uws_res_send_when_complete(res: &Http1Response);
        pub(super) safe fn uws_res_close_after_message_if_parsing(
            res: &Http1Response,
            drop_corked: bool,
        ) -> bool;
        pub(super) safe fn uws_res_clear_handlers_of(res: &Http1Response, user_data: *mut c_void);
        pub(super) safe fn uws_res_end(res: &Http1Response, data: &UsIoVec, close_connection: bool);
        pub(super) safe fn uws_res_flush_headers(res: &Http1Response, flush_immediately: bool);
        pub(super) safe fn uws_res_is_corked(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_pause(res: &Http1Response);
        pub(super) safe fn uws_res_resume(res: &Http1Response);
        pub(super) safe fn uws_res_is_paused(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_write_informational(res: &Http1Response, data: &UsIoVec);
        pub(super) safe fn uws_res_write_status(res: &Http1Response, status: &UsIoVec);
        pub(super) safe fn uws_res_write_header(
            res: &Http1Response,
            key: &UsIoVec,
            value: &UsIoVec,
        );
        pub(super) safe fn uws_res_write_header_int(res: &Http1Response, key: &UsIoVec, value: u64);
        pub(super) safe fn uws_res_end_without_body(res: &Http1Response, close_connection: bool);
        pub(super) safe fn uws_res_end_head_of_stream(res: &Http1Response, close_connection: bool);
        pub(super) safe fn uws_res_accept_request_body(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_abandon(res: &Http1Response);
        pub(super) safe fn uws_res_request_writable(res: &TCPResponse);
        pub(super) safe fn uws_res_end_sendfile(
            res: &Http1Response,
            write_offset: u64,
            close_connection: bool,
        );
        pub(super) safe fn uws_res_timeout(res: &Http1Response, timeout: u8);
        pub(super) safe fn uws_res_reset_timeout(res: &Http1Response);
        pub(super) safe fn uws_res_close_if_done_and_marked(res: &Http1Response);
        pub(super) safe fn uws_res_get_buffered_amount(res: &Http1Response) -> u64;
        pub(super) safe fn uws_res_has_fully_drained(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_write(
            res: &Http1Response,
            data: &UsIoVec,
            written: &mut usize,
        ) -> bool;
        pub(super) safe fn uws_res_try_write_body(
            res: &Http1Response,
            data: &UsIoVec,
            is_first: bool,
        ) -> usize;
        pub(super) safe fn uws_res_spill_body(res: &Http1Response, data: &UsIoVec);
        pub(super) safe fn uws_res_has_responded(res: &Http1Response) -> bool;
        pub(super) safe fn uws_res_on_writable(
            res: &Http1Response,
            tls: Option<extern "C" fn(&TLSResponse, u64, *mut c_void) -> bool>,
            tcp: Option<extern "C" fn(&TCPResponse, u64, *mut c_void) -> bool>,
            user_data: *mut c_void,
        );
        pub(super) safe fn uws_res_clear_on_writable(res: &Http1Response);
        pub(super) safe fn uws_res_on_aborted(
            res: &Http1Response,
            tls: Option<extern "C" fn(&TLSResponse, *mut c_void)>,
            tcp: Option<extern "C" fn(&TCPResponse, *mut c_void)>,
            optional_data: *mut c_void,
        );
        pub(super) safe fn uws_res_on_timeout(
            res: &Http1Response,
            tls: Option<extern "C" fn(&TLSResponse, *mut c_void)>,
            tcp: Option<extern "C" fn(&TCPResponse, *mut c_void)>,
            optional_data: *mut c_void,
        );
        pub(super) safe fn uws_res_try_end(
            res: &Http1Response,
            data: &UsIoVec,
            total: usize,
            close: bool,
        ) -> bool;
        pub(super) safe fn uws_res_end_stream(res: &Http1Response, close_connection: bool);
        pub(super) safe fn uws_res_prepare_for_sendfile(res: &Http1Response);
        pub(super) safe fn uws_res_get_native_handle(res: &Http1Response) -> *mut us_socket_t;
        pub(super) safe fn uws_res_on_data(
            res: &Http1Response,
            tls: Option<OnDataCallback<TLSResponse>>,
            tcp: Option<OnDataCallback<TCPResponse>>,
            optional_data: *mut c_void,
        );
        pub(super) safe fn uws_res_cork<'f>(
            res: &Http1Response,
            ctx: CorkContext<'f>,
            callback: CorkCallback<'f>,
        );
    }
}
