//! HTTP/2 for `Bun.serve()`. Method names mirror NewApp/NewResponse (and h3) 1:1 so
//! callers (including the AnyResponse dispatch arms) see the same surface
//! regardless of transport. Requests are [`crate::h3::Request`].

use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::mem::ManuallyDrop;
use core::ptr;
use core::sync::atomic::Ordering;
use std::rc::Rc;
use std::time::Instant;

use bun_core::ffi::slice;
use bun_http_types::Method::Method;
use bun_http2::server::{self, Close, Socket as _};
use bun_opaque::opaque_deref_mut;
use bun_ptr::{AnyRefCounted, BackRef, RefPtr};

use crate::app::{self, BUN_DEFAULT_MAX_HTTP_HEADER_SIZE, ConnectionChange, Http2, Http2App};
use crate::h3::Head;
use crate::http1::{VACATED_LEN, VACATED_OFFSET};
use crate::idle_timeout::{IdleTimeout, seconds_after_stop};
use crate::quic::Header;
use crate::request::Routes;
use crate::response::{State, WriteResult};
use crate::socket_group::VTable;
use crate::{
    AnyRequest, AnyResponse, CloseCode, Loop, SocketAddress, SocketGroup, SocketKind, thunk,
    us_socket_t, uws_res,
};

pub use crate::h3::Request;

type Server = server::Server<Host>;
type Connection = server::Connection<Host>;
type Stream = server::Stream<Host>;

// ──────────────────────────────────────────────────────────────────────────
// Response
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_ffi! { pub struct Response; }

impl Response {
    fn of<'a>(stream: &Rc<Stream>) -> &'a mut Self {
        opaque_deref_mut(Rc::as_ptr(stream).cast_mut().cast())
    }
    fn stream(&self) -> ManuallyDrop<Rc<Stream>> {
        // SAFETY: from `of`. Its connection holds it for as long as a handler may.
        ManuallyDrop::new(unsafe { Rc::from_raw(self.as_mut_ptr().cast()) })
    }

    pub fn end(&mut self, data: &[u8], _close_connection: bool) {
        self.stream().end(data)
    }
    pub(crate) fn try_end(&mut self, data: &[u8], total: usize, _close_connection: bool) -> bool {
        self.stream().try_end(data, total as u64)
    }
    pub(crate) fn accept_request_body(&mut self) -> bool {
        self.stream().accept_request_body()
    }
    pub fn end_without_body(&mut self, _close_connection: bool) {
        self.stream().end_without_body()
    }
    pub(crate) fn end_stream(&mut self, _close_connection: bool) {
        self.stream().end_stream()
    }
    pub(crate) fn end_send_file(&mut self, _write_offset: u64, _close_connection: bool) {
        self.stream().end_stream()
    }
    /// Streams share a connection; the TCP close-when-idle gate has no per-stream equivalent.
    pub(crate) fn close_if_done_and_marked(&mut self) {}
    pub(crate) fn write(&mut self, data: &[u8]) -> WriteResult {
        match self.stream().write(data) {
            Ok(len) => WriteResult::WantMore(len),
            Err(len) => WriteResult::Backpressure(len),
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
        self.stream().write_status(status)
    }
    pub fn write_header(&mut self, key: &[u8], value: &[u8]) {
        self.stream().write_header(key, value)
    }
    pub(crate) fn write_header_int(&mut self, key: &[u8], value: u64) {
        self.stream().write_header_int(key, value)
    }
    pub(crate) fn write_informational(&mut self, _data: &[u8]) {
        // node:http (the only caller) never reaches HTTP/2; kept for AnyResponse dispatch parity.
    }
    pub(crate) fn flush_headers(&mut self, _immediate: bool) {
        self.stream().flush_headers()
    }
    /// The handler started consuming the request body: widen this stream's
    /// receive window from the small initial value.
    pub fn grow_request_window(&mut self) {
        self.stream().widen_receive_window()
    }
    pub(crate) fn pause(&mut self) {
        self.stream().pause()
    }
    pub(crate) fn resume(&mut self) {
        self.stream().resume()
    }
    pub(crate) fn timeout(&mut self, seconds: u8) {
        self.stream().set_timeout(seconds)
    }
    pub(crate) fn reset_timeout(&mut self) {
        self.stream().reset_timeout()
    }
    pub(crate) fn get_buffered_amount(&mut self) -> u64 {
        self.stream().buffered_amount() as u64
    }
    pub(crate) fn has_responded(&mut self) -> bool {
        !self.state().is_response_pending()
    }
    pub(crate) fn state(&mut self) -> State {
        State::from_bits_retain(self.stream().state().bits().into())
    }
    pub(crate) fn should_close_connection(&mut self) -> bool {
        self.state().is_http_connection_close()
    }
    /// True once the stream is retired (peer reset, connection closed, or
    /// `server.stop(true)` from inside the handler) even if onAborted was not
    /// armed yet; the handle stays valid until the current call unwinds.
    pub(crate) fn is_closed(&self) -> bool {
        self.stream().is_retired()
    }
    /// END_STREAM on the HEADERS frame, or `content-length: 0`.
    pub fn request_body_ended(&self) -> bool {
        self.stream().has_request_body_ended()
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
        let socket = self.stream().socket()?.get();
        // SAFETY: from `adopt`.
        unsafe { uws_res::of(socket) }.get_remote_socket_info()
    }
    pub(crate) fn force_close(&mut self) {
        self.stream().abort()
    }

    pub(crate) fn on_writable<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, u64, AnyResponse) -> bool + Copy + 'static,
    {
        let handler: server::OnWritable<Host> = |stream, offset, ud| {
            ud.is_null() || thunk::zst::<H>()(ud.cast(), offset, AnyResponse::H2(Self::of(stream)))
        };
        self.stream().set_on_writable(Some(handler), ud.cast())
    }
    pub(crate) fn clear_on_writable(&mut self) {
        self.stream().set_on_writable(None, ptr::null_mut())
    }
    fn on_event<UD, H>(stream: &Rc<Stream>, ud: *mut c_void)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        if !ud.is_null() {
            thunk::zst::<H>()(ud.cast(), AnyResponse::H2(Self::of(stream)));
        }
    }
    pub(crate) fn on_aborted<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        (self.stream()).set_on_aborted(Some(Self::on_event::<UD, H>), ud.cast())
    }
    pub(crate) fn clear_aborted(&mut self) {
        self.stream().set_on_aborted(None, ptr::null_mut())
    }
    pub fn on_timeout<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse) + Copy + 'static,
    {
        (self.stream()).set_on_timeout(Some(Self::on_event::<UD, H>), ud.cast())
    }
    pub(crate) fn clear_timeout(&mut self) {
        self.stream().set_on_timeout(None, ptr::null_mut())
    }
    pub(crate) fn on_data<UD, H>(&mut self, _handler: H, ud: *mut UD)
    where
        H: Fn(*mut UD, AnyResponse, &[u8], bool) + Copy + 'static,
    {
        let handler: server::OnData<Host> = |stream, chunk, is_last, ud| {
            if !ud.is_null() {
                thunk::zst::<H>()(ud.cast(), AnyResponse::H2(Self::of(stream)), chunk, is_last);
            }
        };
        self.stream().set_on_data(Some(handler), ud.cast())
    }
    pub(crate) fn clear_on_data(&mut self) {
        self.stream().set_on_data(None, ptr::null_mut())
    }
    pub(crate) fn corked<F: FnOnce()>(&mut self, f: F) {
        self.stream().cork(f)
    }
    pub(crate) fn run_corked_with_type<UD>(&mut self, handler: fn(&UD), ud: &UD) {
        self.corked(|| handler(ud))
    }
}

/// SAFETY: `key` and `value` have that many bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn uws_h2_res_write_header(
    res: &mut Response,
    key: *const u8,
    key_len: usize,
    value: *const u8,
    value_len: usize,
) {
    // SAFETY: forwarded.
    unsafe { res.write_header(slice(key, key_len), slice(value, value_len)) }
}

// ──────────────────────────────────────────────────────────────────────────
// App
// ──────────────────────────────────────────────────────────────────────────

bun_opaque::opaque_ffi! { pub struct App; }

#[derive(Clone, Copy)]
struct Socket(*mut us_socket_t);

impl Socket {
    fn get<'a>(self) -> &'a us_socket_t {
        // SAFETY: the connection forgets it in the close event.
        unsafe { &*self.0 }
    }

    fn data_ptr(self) -> *mut SocketData {
        (self.get().ext_ptr::<u8>())
            .wrapping_add(VACATED_OFFSET)
            .cast()
    }

    fn data<'a>(self) -> &'a SocketData {
        // SAFETY: from `adopt`.
        unsafe { &*self.data_ptr() }
    }

    fn connection(self) -> ManuallyDrop<Rc<Connection>> {
        // SAFETY: from `adopt`, and `on_close` is the last event.
        ManuallyDrop::new(unsafe { Rc::from_raw(self.data().connection) })
    }
}

struct SocketData {
    connection: *const Connection,
    /// While it counts the socket.
    parent: Cell<Option<BackRef<app::Context>>>,
    idle_timer: IdleTimeout,
}

const _: () = assert!(size_of::<SocketData>() <= VACATED_LEN);

impl server::Socket for Socket {
    fn write(self, bytes: &[u8]) -> usize {
        self.get().write(bytes).max(0) as usize
    }
    fn request_writable(self) {
        self.get().request_writable()
    }
    fn pause(self) {
        self.get().pause()
    }
    fn resume(self) {
        self.get().resume()
    }
    fn shutdown(self) {
        self.get().shutdown()
    }
    fn is_shut_down(self) -> bool {
        self.get().is_shutdown()
    }
    fn close(self, how: Close) {
        match how {
            Close::Normally => self.get().close(CloseCode::normal),
            Close::Now => self.get().close_now(),
            Close::Lingering => self.get().close_lingering(),
            Close::AsThreadEnds => self.get().close(CloseCode::fast_shutdown),
        }
    }
    fn report_gone(self) {
        if let Some(parent) = self.data().parent.take() {
            parent.report(ConnectionChange::Gone);
        }
    }
    fn set_timeout(self, seconds: u8) {
        self.data().idle_timer.arm(self.get(), seconds)
    }
    fn extend_timeout(self, seconds: u8) -> bool {
        (self.data().idle_timer).rearm_if_peer_still_reads(self.get(), seconds)
    }
}

struct Host {
    routes: Routes<Response, Request>,
    date: &'static Cell<[u8; 29]>,
    schedule_drain: Cell<Option<(fn(*mut App), *mut App)>>,
}

impl server::Host for Host {
    type Socket = Socket;
    type Field = Header;

    fn field(name: &[u8], value: &[u8]) -> Header {
        Header::init(name, value, None)
    }
    fn route(&self, stream: &Rc<Stream>, request: server::Request<'_, Header>) -> bool {
        let head = Head {
            target: request.path,
            authority: request.authority,
            content_length: request.content_length,
            fields: request.fields,
        };
        head.dispatch(request.method, &self.routes, Response::of(stream))
    }
    fn date(&self) -> [u8; 29] {
        self.date.get()
    }
    fn max_header_size(&self) -> usize {
        BUN_DEFAULT_MAX_HTTP_HEADER_SIZE.load(Ordering::Relaxed)
    }
    fn schedule_drain(&self) {
        if let Some((cb, app)) = self.schedule_drain.get() {
            cb(app);
        }
    }
    fn now(&self) -> Instant {
        Instant::now()
    }
}

struct Context {
    group: SocketGroup,
    server: Rc<Server>,
}

impl Context {
    fn new(idle_timeout_s: u8, max_request_body_size: u64) -> Rc<Self> {
        let host = Host {
            routes: Routes::default(),
            date: &Loop::get().data().date,
            schedule_drain: Cell::new(None),
        };
        let context = Rc::new(Self {
            group: SocketGroup::default(),
            server: Server::new(host, idle_timeout_s, max_request_body_size),
        });
        // SAFETY: the parent holds it, and `OwnedApp` closes its sockets.
        unsafe { (context.group).init(Loop::get(), Some(&VTABLE), ptr::null_mut()) };
        context
    }

    fn connections(&self) -> impl Iterator<Item = Rc<Connection>> {
        (self.group.sockets().into_iter())
            .map(|socket| Rc::clone(&Socket(socket.as_mut_ptr()).connection()))
    }
}

impl Http2App for Context {
    fn adopt(&self, res: &uws_res, parent: &app::Context, preface_len: usize, data: &[u8]) {
        if res.has_ended() {
            return;
        }
        let (is_counted, socket) = (res.vacate_for_http2(), Socket(res.raw().as_mut_ptr()));
        // SAFETY: there is room, and no event comes before the write.
        unsafe {
            let group = self.group.initialized().expect("by `new`");
            socket.get().move_to(group, SocketKind::Dynamic);
            let connection = Connection::new(Rc::clone(&self.server), socket, preface_len);
            socket.data_ptr().write(SocketData {
                connection: Rc::into_raw(connection),
                parent: Cell::new(is_counted.then(|| BackRef::new(parent))),
                idle_timer: IdleTimeout::default(),
            });
        }
        socket.get().set_allows_half_open(false);
        // Until the first stream.
        socket.set_timeout(match self.server.is_stopping() {
            true => seconds_after_stop(self.server.idle_timeout()),
            false => self.server.idle_timeout(),
        });
        if data.is_empty() {
            socket.connection().flush();
        } else {
            socket.connection().on_data(data);
        }
    }

    fn close_all(&self, thread_ends: bool) {
        let how = match thread_ends {
            true => Close::AsThreadEnds,
            false => Close::Now,
        };
        Connection::close_all(self.connections(), how);
    }

    fn close_idle(&self, close_when_idle: bool) -> usize {
        Connection::close_idle(&self.server, self.connections(), close_when_idle)
    }
}

static VTABLE: VTable = VTable {
    on_open: None,
    on_data: Some(on_data),
    on_fd: None,
    on_writable: Some(on_writable),
    on_close: Some(on_close),
    on_timeout: Some(on_timeout),
    on_end: Some(on_end),
    on_connect_error: None,
    on_connecting_error: None,
    on_handshake: None,
};

extern "C" fn on_data(socket: &us_socket_t, data: *mut u8, len: c_int) -> *mut us_socket_t {
    let socket = socket.as_mut_ptr();
    if !Socket(socket).get().is_shutdown() {
        // SAFETY: the loop lends what it read for the call.
        (Socket(socket).connection()).on_data(unsafe { slice(data, len as usize) });
    }
    socket
}

extern "C" fn on_writable(socket: &us_socket_t) -> *mut us_socket_t {
    let socket = socket.as_mut_ptr();
    Socket(socket).connection().on_writable();
    socket
}

extern "C" fn on_close(socket: &us_socket_t, _: c_int, _: *mut c_void) -> *mut us_socket_t {
    let socket = socket.as_mut_ptr();
    ManuallyDrop::into_inner(Socket(socket).connection()).on_close();
    Socket(socket).report_gone();
    socket
}

extern "C" fn on_timeout(socket: &us_socket_t) -> *mut us_socket_t {
    let socket = socket.as_mut_ptr();
    Socket(socket).connection().on_timeout();
    socket
}

extern "C" fn on_end(socket: &us_socket_t) -> *mut us_socket_t {
    let socket = socket.as_mut_ptr();
    Rc::clone(&Socket(socket).connection()).on_end();
    socket
}

/// It has to go right before its parent.
pub struct OwnedApp(Rc<Context>);

impl OwnedApp {
    /// Attach an HTTP/2 context to `parent`: its connections that negotiate
    /// "h2" via ALPN (or, without TLS, open with the prior-knowledge preface)
    /// are served by this app's routes. With `allow_http1 == false` the
    /// parent stops serving HTTP/1.x.
    pub fn new<const SSL: bool>(
        parent: &mut crate::app::App<SSL>,
        allow_http1: bool,
        idle_timeout_s: u8,
        max_request_body_size: u64,
    ) -> Self {
        let context = Context::new(idle_timeout_s, max_request_body_size);
        parent.attach_http2(Http2 {
            app: Rc::<Context>::clone(&context),
            allows_http1: allow_http1,
        });
        Self(context)
    }

    pub fn as_ptr(&self) -> *mut App {
        Rc::as_ptr(&self.0).cast_mut().cast()
    }
}

impl Drop for OwnedApp {
    #[inline(never)]
    fn drop(&mut self) {
        self.0.close_all(false);
        self.0.server.cancel_drain();
    }
}

impl App {
    fn server(&self) -> &Rc<Server> {
        // SAFETY: from `OwnedApp::as_ptr`, which its holder keeps for as long as it uses this.
        &unsafe { &*self.as_mut_ptr().cast::<Context>() }.server
    }
    fn routes(&self) -> &Routes<Response, Request> {
        &self.server().host.routes
    }
    /// Streams parked on backpressure need another drain pass outside the
    /// current call; `cb` should arrange for [`drain`] to run soon.
    pub fn on_schedule_drain(&mut self, cb: fn(*mut App)) {
        (self.server().host.schedule_drain).set(Some((cb, self.as_mut_ptr())))
    }
    /// True if it has to run again, with no event to wait for.
    pub fn drain(&mut self) -> bool {
        Rc::clone(self.server()).drain()
    }
    pub fn clear_routes(&mut self) {
        self.routes().clear()
    }

    fn route<UD, H>(&mut self, method: Option<Method>, pattern: &[u8], ud: *mut UD, _handler: H)
    where
        H: Fn(&UD, &mut Request, &mut Response) + Copy + 'static,
    {
        extern "C" fn cb<UD, H>(res: *mut Response, req: *mut Request, p: *mut c_void)
        where
            H: Fn(&UD, &mut Request, &mut Response) + Copy + 'static,
        {
            // SAFETY: `p` is the registered `*mut UD` (non-null by route registration).
            let Some(ud) = (unsafe { p.cast::<UD>().as_ref() }) else {
                return;
            };
            thunk::zst::<H>()(ud, opaque_deref_mut(req), opaque_deref_mut(res));
        }
        self.routes().add(method, pattern, cb::<UD, H>, ud.cast());
    }

    /// `route` for an intrusively-refcounted `U` as the route userdata; see
    /// [`method_ref`](Self::method_ref).
    fn route_ref<U: AnyRefCounted + 'static, H>(
        &mut self,
        method: Option<Method>,
        pattern: &[u8],
        owner: &RefPtr<U>,
    ) where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        extern "C" fn cb<U: AnyRefCounted + 'static, H>(
            res: *mut Response,
            req: *mut Request,
            p: *mut c_void,
        ) where
            H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
        {
            // SAFETY: `p` is the pointer registered with this thunk; the registrant holds a ref on it while the route is registered.
            let owner = unsafe { RefPtr::init_ref(p.cast::<U>()) };
            thunk::zst::<H>()(owner, AnyRequest::H3(req), AnyResponse::H2(res));
        }
        (self.routes()).add(method, pattern, cb::<U, H>, owner.as_ptr().cast());
    }

    pub fn any<UD, H>(&mut self, p: &[u8], ud: *mut UD, h: H)
    where
        H: Fn(&UD, &mut Request, &mut Response) + Copy + 'static,
    {
        self.route(None, p, ud, h);
    }

    pub fn method<UD, H>(&mut self, m: Method, p: &[u8], ud: *mut UD, h: H)
    where
        H: Fn(&UD, &mut Request, &mut Response) + Copy + 'static,
    {
        self.route(Some(m), p, ud, h);
    }

    /// [`method`](Self::method) with an intrusively-refcounted `U` as the
    /// route userdata. The registrant keeps a ref on `owner` for as long as the
    /// route is registered, so the trampoline can hand the handler a ref of its own.
    pub fn method_ref<U: AnyRefCounted + 'static, H>(
        &mut self,
        m: Method,
        p: &[u8],
        _h: H,
        owner: &RefPtr<U>,
    ) where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        self.route_ref::<U, H>(Some(m), p, owner);
    }

    /// [`any`](Self::any) counterpart of [`method_ref`](Self::method_ref).
    pub fn any_ref<U: AnyRefCounted + 'static, H>(&mut self, p: &[u8], _h: H, owner: &RefPtr<U>)
    where
        H: Fn(RefPtr<U>, AnyRequest, AnyResponse) + Copy + 'static,
    {
        self.route_ref::<U, H>(None, p, owner);
    }
}
