//! A generic wrapper for the HTTP(s) Server `RequestContext`s.
//! Only really exists because of `NewServer()` and `NewRequestContext()` generics.

use core::cell::Cell;
use core::ffi::c_uint;

use bun_ptr::RefPtr;
use bun_uws as uws;

use crate::server::jsc::JSGlobalObject;
use crate::webcore::{CookieMapRef, DrainResult, ReadableStream, body};

use super::request_context::RequestContext;

// The four monomorphizations of `NewRequestContext` (ssl × mux),
// where mux = HTTP/2 or HTTP/3.
type HttpCtx = RequestContext<false, false>;
type HttpsCtx = RequestContext<true, false>;
type HttpMuxCtx = RequestContext<false, true>;
type HttpsMuxCtx = RequestContext<true, true>;

// The `bun_ptr::impl_tagged_ptr_union!` macro hits the orphan rule from
// outside `bun_ptr`, so store `(tag: u8, ptr: *mut ())` as two fields.
// A tagged-pointer pack would be 8 bytes instead of 16. AnyRequestContext is
// stored inside `webcore::Request` (one per in-flight request); if profiling
// flags the extra 8 bytes, move the impl_tagged_ptr_union! invocation into
// `bun_ptr` for these four types.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum CtxTag {
    None = 0,
    Http,
    Https,
    HttpMux,
    HttpsMux,
}

#[derive(Copy, Clone)]
pub struct AnyRequestContext {
    tag: CtxTag,
    ptr: *mut (),
}

impl AnyRequestContext {
    pub(crate) const NULL: Self = Self {
        tag: CtxTag::None,
        ptr: core::ptr::null_mut(),
    };
}

/// A ref on the context.
pub(crate) struct AnyRequestContextRef(AnyRequestContext);

const fn ctx_tag_for(ssl: bool, mux: bool) -> CtxTag {
    match (ssl, mux) {
        (false, false) => CtxTag::Http,
        (true, false) => CtxTag::Https,
        (false, true) => CtxTag::HttpMux,
        (true, true) => CtxTag::HttpsMux,
    }
}

impl AnyRequestContext {
    pub(crate) fn init<const SSL: bool, const MUX: bool>(
        request_ctx: *const RequestContext<SSL, MUX>,
    ) -> Self {
        Self {
            tag: const { ctx_tag_for(SSL, MUX) },
            ptr: request_ctx as *mut (),
        }
    }
}

/// Dispatch `$body` to the concrete RequestContext type behind the tagged
/// pointer. The pointer types only differ in their const-generic parameters
/// (ssl/mux), so every method body is identical — this collapses what
/// used to be hand-written switch arms per accessor.
///
/// Rust closures cannot be generic over
/// `T`, so a macro is the closest structural equivalent.
macro_rules! dispatch {
    ($self:expr, $default:expr, |$ctx:ident| $body:expr) => {{
        let this = $self;
        macro_rules! arm {
            ($Ty:ty) => {{
                // SAFETY: tag matched; ptr is non-null and live for the
                // duration of the dispatch arm. `RequestContext` is
                // interior-mutable, so a shared reborrow suffices.
                let $ctx = unsafe { &*this.ptr.cast::<$Ty>() };
                $body
            }};
        }
        match this.tag {
            CtxTag::None => $default,
            CtxTag::Http => arm!(HttpCtx),
            CtxTag::Https => arm!(HttpsCtx),
            CtxTag::HttpMux => arm!(HttpMuxCtx),
            CtxTag::HttpsMux => arm!(HttpsMuxCtx),
        }
    }};
    // Raw-pointer variant: hands the typed `*mut T` to `$body`. For a callee
    // which may release the context in its own frame.
    ($self:expr, $default:expr, ptr |$T:ident, $ptr:ident| $body:expr) => {{
        let this = $self;
        macro_rules! arm {
            ($Ty:ty) => {{
                type $T = $Ty;
                let $ptr = this.ptr.cast::<$T>();
                $body
            }};
        }
        match this.tag {
            CtxTag::None => $default,
            CtxTag::Http => arm!(HttpCtx),
            CtxTag::Https => arm!(HttpsCtx),
            CtxTag::HttpMux => arm!(HttpMuxCtx),
            CtxTag::HttpsMux => arm!(HttpsMuxCtx),
        }
    }};
}

impl<const SSL: bool, const MUX: bool> From<RefPtr<RequestContext<SSL, MUX>>>
    for AnyRequestContextRef
{
    fn from(ctx: RefPtr<RequestContext<SSL, MUX>>) -> Self {
        Self(AnyRequestContext::init(ctx.into_raw()))
    }
}

impl AnyRequestContextRef {
    #[inline(never)]
    pub(crate) fn do_render_with_body(self, value: &mut body::Value) {
        bun_removable_features::removable_definition!(Serve, Self::do_render_with_body);
        dispatch!(self.0, (), |ctx| ctx.do_render_with_body(value, None))
    }
}

impl core::ops::Deref for AnyRequestContextRef {
    type Target = AnyRequestContext;
    fn deref(&self) -> &AnyRequestContext {
        &self.0
    }
}

impl Drop for AnyRequestContextRef {
    fn drop(&mut self) {
        // SAFETY: `self` owns the ref that `from` was given.
        unsafe { dispatch!(self.0, (), ptr | T, ptr | drop(RefPtr::<T>::from_raw(ptr))) }
    }
}

impl AnyRequestContext {
    pub(crate) fn set_deferred_request(
        self,
        deferred: crate::bake::dev_server::deferred_request::Handle,
    ) {
        dispatch!(self, (), |ctx| {
            let old = ctx.deferred_request.replace(Some(deferred));
            debug_assert!(old.is_none(), "deferred_request set twice");
        })
    }

    pub(crate) fn memory_cost(self) -> usize {
        dispatch!(self, 0, |ctx| ctx.memory_cost())
    }

    pub(crate) fn get<const SSL: bool, const MUX: bool>(
        self,
    ) -> Option<*mut RequestContext<SSL, MUX>> {
        if self.tag == const { ctx_tag_for(SSL, MUX) } {
            Some(self.ptr.cast())
        } else {
            None
        }
    }

    pub(crate) fn set_timeout(self, seconds: c_uint) -> bool {
        dispatch!(self, false, |ctx| ctx.set_timeout(seconds))
    }

    pub(crate) fn set_cookies(self, cookie_map: CookieMapRef) {
        dispatch!(self, (), |ctx| ctx.set_cookies(cookie_map))
    }

    pub(crate) fn get_remote_socket_info(self) -> Option<uws::SocketAddress> {
        dispatch!(self, None, |ctx| ctx.get_remote_socket_info())
    }

    pub(crate) fn detach_request(self) {
        dispatch!(self, (), |ctx| ctx.detach_request())
    }

    pub(crate) fn get_request(this: &Cell<Self>) -> Option<&uws::Request> {
        dispatch!(this.get(), None, |ctx| ctx.req())
    }

    pub(crate) fn set_signal_aborted(self, reason: crate::server::jsc::CommonAbortReason) {
        dispatch!(self, (), |ctx| ctx.set_signal_aborted(reason))
    }

    /// Address of the server that received this request. `None` once detached.
    pub(crate) fn server_ptr(self) -> Option<*const ()> {
        dispatch!(self, None, |ctx| {
            ctx.try_server()
                .map(|server| server.as_const_ptr().cast::<()>())
        })
    }

    /// For a caller that answers the request by itself.
    pub(crate) fn detach_response(self) {
        dispatch!(self, (), |ctx| drop(ctx.detach_response()))
    }

    pub(crate) fn end_with_internal_server_error(self) {
        dispatch!(self, (), |ctx| ctx.end_with_internal_server_error())
    }

    pub(crate) fn on_start_buffering(self) {
        dispatch!(self, (), |ctx| ctx.on_start_buffering())
    }

    pub(crate) fn on_start_streaming_request_body(self) -> DrainResult {
        dispatch!(self, DrainResult::Aborted, |ctx| ctx
            .on_start_streaming_request_body())
    }

    pub(crate) fn on_request_body_readable_stream_available(
        self,
        global_this: &JSGlobalObject,
        readable: ReadableStream,
    ) {
        dispatch!(self, (), |ctx| ctx
            .on_request_body_readable_stream_available(global_this, readable))
    }

    pub(super) fn on_file_stream_complete(self) {
        dispatch!(self, (), ptr | T, ptr | T::on_file_stream_complete(ptr))
    }

    pub(super) fn on_abort(self, resp: uws::AnyResponse) {
        dispatch!(self, (), ptr | T, ptr | T::on_abort(ptr, resp))
    }

    pub fn on_request_body_stream_drained(self) {
        dispatch!(self, (), |ctx| ctx.on_request_body_stream_drained())
    }

    pub fn write_chunk(
        self,
        data: &crate::webcore::streams::Result<'_>,
    ) -> crate::webcore::streams::Writable<'static> {
        dispatch!(self, crate::webcore::streams::Writable::Done, |ctx| ctx
            .write_chunk(data))
    }

    pub fn end_chunk(self, err: Option<&crate::webcore::streams::StreamError>) {
        dispatch!(self, (), ptr | T, ptr | T::end_chunk(ptr, err))
    }
}
