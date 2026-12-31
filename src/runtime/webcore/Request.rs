//! https://developer.mozilla.org/en-US/docs/Web/API/Request

use core::cell::{Cell, OnceCell};
use std::borrow::Cow;

use bun_jsc::JsCell;

use super::response::HeadersRef;
use crate::api::AnyRequestContext;
use crate::generated_bindgen::response::js_Request as js;
use crate::webcore::BlobExt as _;
use crate::webcore::body::{self, BodyHiveHandle, BodyMixin, Value as BodyValue};
use crate::webcore::fetch::request_init::{self, HeadersInit, InitSources};
use crate::webcore::jsc::{HTTPHeaderName, JSGlobalObject, JSValue, JsError, JsRef, JsResult};
use crate::webcore::{AbortSignal, Blob, FetchHeaders, ReadableStream, Response};
use bun_core::fmt as bun_fmt;
use bun_core::{String as BunString, StringView, WTFString, strings};
use bun_http_jsc::fetch_enums_jsc::{
    fetch_cache_mode_to_js, fetch_redirect_to_js, fetch_request_mode_to_js,
};
use bun_http_jsc::method_jsc::{self, MethodJsc as _};
use bun_http_types::FetchCacheMode::FetchCacheMode;
use bun_http_types::FetchRedirect::FetchRedirect;
use bun_http_types::FetchRequestMode::FetchRequestMode;
use bun_http_types::HttpScheme;
use bun_http_types::Method::{Method, OwnedMethod};
use bun_jsc::AbortSignalRef;
use bun_jsc::EncodedSliceJsc as _;
use bun_jsc::HasJsRef as _;
use bun_jsc::StringJsc as _;
use bun_jsc::bindgen::threads::{Claimable, Sharing};
use bun_jsc::bindgen::{JsLocal, JsScope, JsStructure, JsWrapper};
use bun_jsc::js_threads::{self, SharedStateLock};
use bun_jsc::webcore_types::BlobInterface;
use bun_ptr::RefPtr;
use bun_ptr::weak_ptr::WeakPtrData;

bun_ptr::intrusive_field!(Request, weak_ptr_data: WeakPtrData);
// SAFETY: see its `#[ref_count(destroy = …)]`. No field reaches a `WeakRef`.
unsafe impl bun_ptr::weak_ptr::HasWeakPtrData for Request {}
pub(crate) type WeakRef = bun_ptr::WeakPtr<Request>;

impl bun_jsc::JsClass for Request {
    fn from_js(value: &JSValue) -> Option<bun_jsc::WrapperGuard<'_, Self>> {
        js::from_js(value)
    }
    fn from_js_direct(value: &JSValue) -> Option<bun_jsc::WrapperGuard<'_, Self>> {
        js::from_js_direct(value)
    }
    fn to_js(self, global: &JSGlobalObject) -> JSValue {
        RefPtr::new(self).to_js(global)
    }
}

/// Every JS-facing member takes `&Request` (not
/// `&mut Request`) so re-entrant JS calls cannot stack two `&mut` to the same
/// instance. Fields the members mutate are wrapped in `Cell` (Copy scalars)
/// or `OnceCell`/`JsCell` (Drop types). `method`/`flags`/`body` are only written during construction or via raw-ptr
/// `destroy`, so stay plain.
#[repr(C)]
#[derive(bun_ptr::CellRefCounted)]
#[ref_count(destroy = bun_ptr::weak_ptr::destroy)]
pub(crate) struct Request {
    pub(crate) url: JsCell<BunString>,

    headers: OnceCell<HeadersRef>,
    /// With threads it only counts until there is a wrapper: `prepare_for_threads` can clear it.
    signal: JsCell<Option<AbortSignalRef>>,
    /// Owning `+1` handle into the per-VM `Body::Value` hive pool. The
    /// `Request` and (when served by `Bun.serve`) the `RequestContext` each
    /// hold their own `+1` on the same slot.
    body: BodyHiveHandle,
    pub(crate) js_ref: JsRef,
    pub method: OwnedMethod,
    pub(crate) request_context: Cell<AnyRequestContext>,
    /// The JS wrapper holds the only ref.
    ref_count: Cell<u32>,
    /// Bun.serve's RequestContext holds a weak reference, which can outlive the wrapper.
    pub(crate) weak_ptr_data: WeakPtrData,
    sharing: Cell<Sharing>,
    /// Other threads fill `url` and `headers` through `request_context`, and set its cookies.
    pub(crate) head_lock: SharedStateLock,
    pub(crate) flags: Flags,
    saved_head: OnceCell<SavedHead>,
    // We must report a consistent value for this
    reported_estimated_size: Cell<usize>,
}

// A size class of the allocator.
#[cfg(not(debug_assertions))]
const _: () = assert!(size_of::<Request>() <= 128);

/// The target of an HTTP/1 request, then the name and value of each field, each behind its length.
/// It costs much less to make than `url` and `headers`. A string is a buffer that takes one word.
struct SavedHead(core::mem::ManuallyDrop<WTFString>);

impl Drop for SavedHead {
    /// Out of line, so that a request without one only pays for the test.
    #[inline(never)]
    fn drop(&mut self) {
        // SAFETY: this is its last use.
        unsafe { core::mem::ManuallyDrop::drop(&mut self.0) }
    }
}

impl SavedHead {
    fn new(req: &bun_uws::Request) -> Self {
        let fields = req.parsed().fields();
        let size = |part: &[u8]| size_of::<u32>() + part.len();
        let sizes = fields.clone().map(|it| size(it.name) + size(it.value));
        let total = size(req.url()) + sizes.sum::<usize>();
        let bytes = WTFString::try_latin1_with(total, |mut bytes| {
            let mut add = |part: &[u8]| {
                bytes.append(&(part.len() as u32).to_ne_bytes());
                bytes.append(part);
            };
            add(req.url());
            for field in fields {
                add(field.name);
                add(field.value);
            }
        });
        Self(core::mem::ManuallyDrop::new(bun_core::handle_oom(bytes)))
    }

    fn parts(&self) -> impl Iterator<Item = &[u8]> + Clone {
        let mut rest = self.0.latin1_slice();
        core::iter::from_fn(move || {
            let (length, after) = rest.split_first_chunk()?;
            let part;
            (part, rest) = after.split_at(u32::from_ne_bytes(*length) as usize);
            Some(part)
        })
    }

    fn fields(&self) -> impl Iterator<Item = (&[u8], &[u8])> + Clone {
        let mut parts = self.parts().skip(1);
        core::iter::from_fn(move || parts.next().zip(parts.next()))
    }

    #[inline(never)]
    fn header(&self, name: &[u8]) -> Option<&[u8]> {
        let (_, value) = (self.fields())
            .find(|it| strings::eql_case_insensitive_ascii_check_length(it.0, name))?;
        (!value.is_empty()).then_some(value)
    }

    #[inline(never)]
    fn to_headers(&self) -> HeadersRef {
        HeadersRef::of_message(self.fields())
    }
}

/// What `url` and `headers` of a server's request are made from.
#[derive(Clone, Copy)]
enum Head<'a> {
    Live(&'a bun_uws::Request),
    Saved(&'a SavedHead),
}

impl<'a> Head<'a> {
    #[inline]
    fn url(self) -> &'a [u8] {
        match self {
            Self::Live(req) => req.url(),
            Self::Saved(saved) => saved.parts().next().unwrap_or_default(),
        }
    }

    #[inline]
    fn header(self, name: &[u8]) -> Option<&'a [u8]> {
        match self {
            Self::Live(req) => req.header(name),
            Self::Saved(saved) => saved.header(name),
        }
    }

    #[inline]
    fn to_headers(self) -> HeadersRef {
        match self {
            Self::Live(req) => HeadersRef::create_from_request(req),
            Self::Saved(saved) => saved.to_headers(),
        }
    }
}

// A `#[repr(C)]` 4-byte struct for direct
// field access — `Request` is only ever passed to C++ by **pointer**, so the absolute size is
// not ABI-locked. `#[repr(C)]` + `assert_ffi_layout!` make the layout
// deterministic and grep-discoverable.
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct Flags {
    pub(crate) redirect: FetchRedirect,
    pub(crate) cache: FetchCacheMode,
    pub(crate) mode: FetchRequestMode,
    pub(crate) scheme: HttpScheme,
}

bun_core::assert_ffi_layout!(Flags, 4, 1; redirect @ 0, cache @ 1, mode @ 2, scheme @ 3);

impl Default for Flags {
    fn default() -> Self {
        Self {
            redirect: FetchRedirect::Follow,
            cache: FetchCacheMode::Default,
            mode: FetchRequestMode::Cors,
            scheme: HttpScheme::Http,
        }
    }
}

// Wire the codegen'd cached `body`/`stream` JS slot accessors + weak `js_ref`
// so the [`BodyMixin`] twin defaults can run generically.
impl crate::webcore::body::BodyOwnerJs for Request {
    #[inline]
    fn js_ref(&self) -> Option<JSValue> {
        self.js_ref.try_get()
    }
    #[inline]
    fn body_get_cached(this: JSValue) -> Option<JSValue> {
        js::body_get_cached(this)
    }
    #[inline]
    fn body_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue) {
        js::body_set_cached(this, global, value)
    }
    #[inline]
    fn stream_get_cached(this: JSValue) -> Option<JSValue> {
        js::stream_get_cached(this)
    }
    #[inline]
    fn stream_set_cached(this: JSValue, global: &JSGlobalObject, value: JSValue) {
        js::stream_set_cached(this, global, value)
    }
}

impl Claimable for Request {
    fn struct_of(value: JSValue) -> *mut Self {
        js::struct_of(value)
    }
    fn sharing(&self) -> &Cell<Sharing> {
        &self.sharing
    }
    fn move_to_this_thread(&self, wrapper: JSValue) {
        bun_removable_features::call_removable!(
            Bodies,
            Abort,
            Request::create_stand_in,
            self,
            wrapper
        );
    }
    /// What is left has no use for a stream.
    fn stand_in(wrapper: JSValue) -> JSValue {
        js::stream_get_cached(wrapper).expect("it has moved")
    }
}

impl BodyMixin for Request {
    #[inline]
    fn get_body_value(&self) -> &mut BodyValue {
        Request::get_body_value(self)
    }
    #[inline]
    fn get_content_type(&self) -> Option<bun_core::Utf8Bytes<'_>> {
        Request::get_content_type(self)
    }
    #[inline]
    fn ensure_headers(&self, global_this: &JSGlobalObject) -> bun_jsc::JsResult<()> {
        self.ensure_fetch_headers(global_this).map(|_| ())
    }
}

// ─── header accessors & simple getters ──────────────────────────────────────
impl Request {
    /// Inherent shim; `impl BodyMixin for Request` supplies the real trait method.
    #[inline]
    pub(crate) fn get_body_value(&self) -> &mut BodyValue {
        self.body_value_mut()
    }

    /// Immutable view of the body value.
    #[inline]
    fn body_value(&self) -> &BodyValue {
        &self.body
    }

    /// R-2: `&self` → `&mut` through the slot's raw pointer. The slot is shared
    /// with `RequestContext.request_body` but never `&mut`-borrowed concurrently
    /// (single-threaded event-loop sequencing). Keep the borrow short.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    fn body_value_mut(&self) -> &mut BodyValue {
        // SAFETY: see R-2 invariant above.
        unsafe { &mut (*self.body.as_ptr()).value }
    }

    #[inline]
    fn head(&self) -> Option<Head<'_>> {
        match AnyRequestContext::get_request(&self.request_context) {
            Some(req) => Some(Head::Live(req)),
            None => self.saved_head.get().map(Head::Saved),
        }
    }

    /// For other threads. Call it before script has the request.
    #[inline(never)]
    pub(crate) fn save_head(&self, req: &bun_uws::Request) {
        self.saved_head.get_or_init(|| SavedHead::new(req));
    }

    fn size_of_saved_head(&self) -> usize {
        self.saved_head
            .get()
            .map_or(0, |it| it.0.latin1_slice().len())
    }

    pub(crate) fn get_or_copy_headers<'a>(
        &self,
        req: impl Into<bun_uws::AnyRequest<'a>>,
    ) -> &HeadersRef {
        self.headers
            .get_or_init(|| HeadersRef::create_from_request(req))
    }

    /// Copies the URL and headers out of `req`, which is `None` for HTTP/2 and HTTP/3.
    pub(crate) fn detach_uws_request(&self, req: Option<&bun_uws::Request>) {
        let _locker = self.head_lock.lock();
        self.ensure_url();

        // we have to clone the request headers here since they will soon belong to a different request
        if let Some(req) = req {
            self.get_or_copy_headers(req);
        }

        self.request_context.get().detach_request();
    }

    /// Returns the headers of the request. If the headers are not already cached, it will create a new FetchHeaders object.
    /// If the headers are empty, it will look at request_context to get the headers.
    /// If the headers are empty and request_context is null, it will create an empty FetchHeaders object.
    pub(crate) fn ensure_fetch_headers(
        &self,
        global_this: &JSGlobalObject,
    ) -> JsResult<&HeadersRef> {
        let _locker = self.head_lock.lock();
        if let Some(headers) = self.headers.get() {
            // headers is already set
            return Ok(headers);
        }

        if let Some(req) = self.head() {
            // we have a request context, so we can get the headers from it
            Ok(self.headers.get_or_init(|| req.to_headers()))
        } else {
            // we don't have a request context, so we need to create an empty headers object
            let headers = HeadersRef::create_empty();
            let body = self.body_value();
            let mut result = body.put_content_type_default(&headers, global_this);
            // Only this header list takes the type of a Blob whose unread stream() is the body.
            if result.is_ok()
                && let BodyValue::Locked(locked) = body
                && let Some(readable) = locked.readable.get()
                && let crate::webcore::readable_stream::Source::Blob(loader) =
                    readable.source().get()
                && !loader.content_type.get().is_empty()
            {
                result = headers.put_default(
                    HTTPHeaderName::ContentType,
                    &StringView::ascii(loader.content_type.get().as_slice()),
                    global_this,
                );
            }
            let headers = self.headers.get_or_init(|| headers);
            result.map(|()| headers)
        }
    }

    pub(crate) fn get_fetch_headers_unless_empty(&self) -> Option<&FetchHeaders> {
        let _locker = self.head_lock.lock();
        let headers = match self.headers.get() {
            Some(headers) => headers,
            None => {
                let head = self.head()?;
                self.headers.get_or_init(|| head.to_headers())
            }
        };
        if headers.is_empty() {
            return None;
        }
        Some(headers)
    }

    /// This should only be called by the JS code. use getFetchHeaders to get the current headers or ensureFetchHeaders to get the headers and create them if they don't exist.
    pub(crate) fn get_headers(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global_this = cx.global();
        if js_threads::enabled() {
            return self.get_headers_with_threads(global_this);
        }
        Ok(self.ensure_fetch_headers(global_this)?.to_js(global_this))
    }

    #[inline(never)]
    fn get_headers_with_threads(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        if self.sharing.get() == Sharing::Moved {
            let stand_in = Self::stand_in(self.js_ref.get_or_undefined());
            // SAFETY: the wrapper of `self` keeps it alive.
            return unsafe { &*js::struct_of(stand_in) }.get_headers_with_threads(global);
        }
        let locker = self.head_lock.lock();
        // Nothing but the body could say what they are.
        if self.sharing.get() == Sharing::Owned
            && self.headers.get().is_none()
            && self.head().is_none()
            && let Some(wrapper) = self.wrapper_of_another_thread()
        {
            wrapper.throw_belongs_to_another_thread(global)?;
        }
        let headers = self.ensure_fetch_headers(global)?;
        drop(locker);
        Ok(headers.to_js(global))
    }

    #[inline(always)]
    pub(crate) fn clone_headers(&self) -> Option<HeadersRef> {
        (self.get_fetch_headers_unless_empty()).map(FetchHeaders::clone_this)
    }

    pub(crate) fn get_content_type(&self) -> Option<bun_core::Utf8Bytes<'_>> {
        let _locker = self.head_lock.lock();
        // The header list has what the handler changed, so the request it was made from comes second.
        if let Some(headers) = self.headers.get() {
            if let Some(value) = headers.fast_get(HTTPHeaderName::ContentType) {
                return Some(value);
            }
        } else if let Some(req) = self.head() {
            if let Some(value) = req.header(b"content-type") {
                return Some(bun_core::Utf8Bytes::Borrowed(value));
            }
        }

        let content_type = self.body_value().content_type().as_slice();
        (!content_type.is_empty()).then_some(bun_core::Utf8Bytes::Borrowed(content_type))
    }
}

impl Request {
    pub(crate) fn memory_cost(&self) -> usize {
        self.request_context.get().memory_cost()
            + self.url.get().byte_slice().len()
            + self.size_of_saved_head()
            + self.body_value().memory_cost()
    }
}

impl Request {
    /// TODO: do we need this?
    pub(crate) fn init2(
        url: BunString,
        headers: Option<HeadersRef>,
        body: BodyHiveHandle,
        method: OwnedMethod,
    ) -> Request {
        Request {
            url: JsCell::new(url),
            headers: headers.map_or_default(OnceCell::from),
            signal: JsCell::new(None),
            body,
            js_ref: JsRef::empty(),
            method,
            flags: Flags::default(),
            request_context: Cell::new(AnyRequestContext::NULL),
            ref_count: Cell::new(1),
            weak_ptr_data: WeakPtrData::EMPTY,
            sharing: Cell::new(Sharing::Owned),
            head_lock: SharedStateLock::new(),
            saved_head: OnceCell::new(),
            reported_estimated_size: Cell::new(0),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.reported_estimated_size.get()
    }

    #[inline(always)]
    pub(crate) fn calculate_estimated_byte_size(&self) {
        self.reported_estimated_size.set(
            self.body_value().estimated_size()
                + self.estimated_size_of_url()
                + self.size_of_saved_head(),
        );
    }
}

impl Request {
    #[inline]
    pub(crate) fn get_body_readable_stream(&self) -> Option<ReadableStream> {
        <Self as BodyMixin>::get_body_readable_stream(self)
    }

    /// The wrapper takes over `self`.
    pub(crate) fn to_js(self: RefPtr<Self>, global_object: &JSGlobalObject) -> JSValue {
        self.wrap(global_object).to_js()
    }

    /// For one that no server knows of.
    fn for_script(self) -> RefPtr<Self> {
        let this = RefPtr::new(self);
        if js_threads::enabled() && !matches!(this.body_value(), BodyValue::Locked(_)) {
            this.sharing.set(Sharing::Shared);
        }
        this
    }

    /// From now on each thread goes through the JS object of the signal.
    #[inline]
    pub(crate) fn prepare_for_threads(&self, wrapper: JSValue, global: &JSGlobalObject) {
        if js_threads::enabled()
            && let Some(signal) = self.signal.get()
        {
            let object = signal.for_request(global);
            js::signal_set_cached(wrapper, global, object);
            if object != signal.to_js(global) {
                // The reference would keep its stand-in listed.
                self.signal.set(None);
            }
        }
    }

    #[inline]
    fn wrapper_of_another_thread(&self) -> Option<JSValue> {
        if !js_threads::enabled() {
            return None;
        }
        (self.js_ref.try_get()).filter(|it| it.belongs_to_another_thread())
    }

    fn with_parts(&self, headers: Option<HeadersRef>, body: BodyValue) -> Self {
        let (url, signal) = (self.url.get().clone(), self.abort_signal());
        Self::from_members(url, self.method.clone(), headers, signal, body, self.flags)
    }

    #[inline(never)]
    fn create_stand_in(&self, wrapper: JSValue) {
        let global = bun_jsc::virtual_machine::VirtualMachine::get().global();
        let body = core::mem::replace(self.get_body_value(), BodyValue::Used);
        let stand_in = RefPtr::new(self.with_parts(self.headers.get().cloned(), body));
        js::stream_set_cached(wrapper, global, stand_in.wrap(global).to_js());
    }

    /// A copy of one that is shared, and stays so.
    #[inline(never)]
    pub(crate) fn snapshot(&self, global: &JSGlobalObject) -> JSValue {
        let headers = self.clone_headers();
        let copy = self.with_parts(headers, self.get_body_value().snapshot(global));
        copy.for_script().to_js(global)
    }

    /// The context is about to go away.
    #[inline]
    pub(crate) fn leave_context(&self) {
        let _locker = self.head_lock.lock();
        self.request_context.set(AnyRequestContext::NULL);
    }

    /// As `to_js`, for code that goes on to use the struct.
    pub(crate) fn wrap(
        self: RefPtr<Self>,
        global_object: &JSGlobalObject,
    ) -> bun_jsc::WrapperGuard<'_, Self> {
        self.calculate_estimated_byte_size();
        let this = js::wrap(self, global_object);
        this.set_js_ref_weak();

        this.check_body_stream_ref(global_object);
        this.keep_stores_of_signal(this.to_js(), global_object);
        this.prepare_for_threads(this.to_js(), global_object);
        this
    }

    /// A listener that script adds to `signal` later is called with them.
    fn keep_stores_of_signal(&self, this_value: JSValue, global: &JSGlobalObject) {
        if let Some(signal) = self.signal.get()
            && let Some(object) = signal.object_with_stores(global)
        {
            js::signal_set_cached(this_value, global, object);
        }
    }
}

impl Request {
    pub(crate) fn write_format<F, W, const ENABLE_ANSI_COLORS: bool>(
        &self,
        this_value: JSValue,
        formatter: &mut F,
        writer: &mut W,
    ) -> core::fmt::Result
    where
        F: bun_jsc::ConsoleFormatter,
        W: core::fmt::Write,
    {
        // Return type narrowed to `core::fmt::Result` (matches
        // Response::write_format / Blob::write_format). Funnel JsError /
        // AllocError through `fmt::Error`.
        let js_err = |_: JsError| core::fmt::Error;

        let params = crate::server::bun_request::params_of(formatter.global_this(), this_value);

        let class_label = if params.is_none() {
            "Request"
        } else {
            "BunRequest"
        };
        match self.body_value_mut().known_size() {
            Some(size) => writeln!(
                writer,
                "{} ({}) {{",
                class_label,
                bun_fmt::size(size, Default::default())
            )?,
            None => writeln!(writer, "{} {{", class_label)?,
        }
        {
            // RAII guard restores indent on every exit incl. `?` error paths.
            // Shadows `formatter` for the block; auto-derefs to `&mut F`.
            let mut formatter = bun_jsc::IndentScope::new(&mut *formatter);

            formatter.write_indent(writer)?;
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>method<d>:<r> \"")?;

            // Wire-form token (e.g. "M-SEARCH"), not the Rust Debug variant identifier.
            write!(writer, "{}", bstr::BStr::new(self.method.as_bytes()))?;
            writer.write_str("\"")?;
            formatter
                .print_comma::<_, ENABLE_ANSI_COLORS>(writer)
                .expect("unreachable");
            writer.write_str("\n")?;

            formatter.write_indent(writer)?;
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>url<d>:<r> ")?;
            self.ensure_url();
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "\"<b>{}<r>\"", self.url.get())?;
            formatter
                .print_comma::<_, ENABLE_ANSI_COLORS>(writer)
                .expect("unreachable");
            writer.write_str("\n")?;

            if let Some(params_object) = params.filter(|it| it.is_cell()) {
                formatter.write_indent(writer)?;
                bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>params<d>:<r> ")?;
                formatter
                    .print_as::<_, ENABLE_ANSI_COLORS>(
                        bun_jsc::FormatTag::Private,
                        writer,
                        params_object,
                        bun_jsc::JSType::Object,
                    )
                    .map_err(js_err)?;
                formatter
                    .print_comma::<_, ENABLE_ANSI_COLORS>(writer)
                    .expect("unreachable");
                writer.write_str("\n")?;
            }

            formatter.write_indent(writer)?;
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>headers<d>:<r> ")?;
            let headers_js = self
                .ensure_fetch_headers(formatter.global_this())
                .map_err(js_err)?
                .to_js(formatter.global_this());
            formatter
                .print_as::<_, ENABLE_ANSI_COLORS>(
                    bun_jsc::FormatTag::Private,
                    writer,
                    headers_js,
                    bun_jsc::JSType::DOMWrapper,
                )
                .map_err(js_err)?;

            match self.body_value_mut() {
                BodyValue::Blob(blob) => {
                    writer.write_str("\n")?;
                    formatter.write_indent(writer)?;
                    blob.write_format::<F, W, ENABLE_ANSI_COLORS>(&mut formatter, writer)?;
                }
                BodyValue::InternalBlob(_) | BodyValue::WTFStringImpl(_) => {
                    writer.write_str("\n")?;
                    formatter.write_indent(writer)?;
                    let size = self.body_value_mut().size();
                    if size == 0 {
                        let empty = Blob::default();
                        empty.write_format::<F, W, ENABLE_ANSI_COLORS>(&mut formatter, writer)?;
                    } else {
                        crate::webcore::blob::write_format_for_size::<W, ENABLE_ANSI_COLORS>(
                            BlobInterface::Blob,
                            size as usize,
                            writer,
                        )?;
                    }
                }
                BodyValue::Locked(_) => {
                    if let Some(stream) = self.get_body_readable_stream() {
                        writer.write_str("\n")?;
                        formatter.write_indent(writer)?;
                        formatter
                            .print_as::<_, ENABLE_ANSI_COLORS>(
                                bun_jsc::FormatTag::Object,
                                writer,
                                stream.value(),
                                stream.value().js_type(),
                            )
                            .map_err(js_err)?;
                    }
                }
                _ => {}
            }
        }
        writer.write_str("\n")?;
        formatter.write_indent(writer)?;
        writer.write_str("}")?;
        Ok(())
    }

    pub(crate) fn get_cache(&self, cx: &mut JsScope<'_>) -> JSValue {
        fetch_cache_mode_to_js(self.flags.cache, cx.global())
    }

    pub(crate) fn get_credentials(&self, cx: &mut JsScope<'_>) -> JSValue {
        cx.global().common_strings().include()
    }

    pub(crate) fn get_destination(&self, cx: &mut JsScope<'_>) -> JSValue {
        JSValue::js_empty_string(cx.global())
    }

    pub(crate) fn get_integrity(&self, cx: &mut JsScope<'_>) -> JSValue {
        JSValue::js_empty_string(cx.global())
    }

    /// The `AbortSignal` this request was constructed with or lazily created
    /// for its `signal` getter, if any.
    #[inline]
    pub(crate) fn abort_signal(&self) -> Option<AbortSignalRef> {
        if js_threads::enabled() {
            return self.abort_signal_with_threads();
        }
        self.signal.get().clone()
    }

    #[inline(never)]
    fn abort_signal_with_threads(&self) -> Option<AbortSignalRef> {
        let Some(wrapper) = self.js_ref.try_get() else {
            return self.signal.get().clone();
        };
        let global = bun_jsc::virtual_machine::VirtualMachine::get().global();
        AbortSignal::of_this_thread(global, js::signal_get_cached(wrapper)?)
    }

    pub(crate) fn get_signal(&self, cx: &mut JsScope<'_>) -> JSValue {
        let global_this = cx.global();
        // It has none, or `prepare_for_threads` would have cached it.
        if js_threads::enabled() {
            return AbortSignal::create(global_this);
        }
        // Already have a C++ instance
        if let Some(signal) = self.signal.get() {
            return signal.to_js(global_this);
        }
        // Lazy create default signal
        let js_signal = AbortSignal::create(global_this);
        js_signal.ensure_still_alive();
        if let Some(signal) = AbortSignal::ref_from_js(js_signal) {
            // `ref_from_js` already bumped the C++ refcount.
            self.signal.set(Some(signal));
        }
        js_signal
    }

    pub(crate) fn get_method(&self, cx: &mut JsScope<'_>) -> JSValue {
        match &self.method {
            OwnedMethod::Known(method) => method.to_js(cx.global()),
            OwnedMethod::Token(token) => bun_core::EncodedSlice::latin1(token).to_js(cx.global()),
        }
    }

    pub(crate) fn get_mode(&self, cx: &mut JsScope<'_>) -> JSValue {
        fetch_request_mode_to_js(self.flags.mode, cx.global())
    }

    pub(crate) fn get_redirect(&self, cx: &mut JsScope<'_>) -> JSValue {
        fetch_redirect_to_js(self.flags.redirect, cx.global())
    }

    pub(crate) fn get_referrer(&self, this: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JSValue {
        // A claim makes the stand-in under this lock.
        let _wrapper_locker = js_threads::Locker::cell(this.to_js());
        let this = if js_threads::enabled() && self.sharing.get() == Sharing::Moved {
            // SAFETY: the wrapper of `self` keeps it alive.
            unsafe { &*js::struct_of(Self::stand_in(this.to_js())) }
        } else {
            self
        };
        let _locker = this.head_lock.lock();
        let headers = if js_threads::enabled() {
            // The answer must not depend on whether the handler has returned yet.
            this.get_fetch_headers_unless_empty()
        } else {
            this.headers.get().map(|it| &**it)
        };
        let referrer = headers.and_then(|it| it.get_other(b"referrer"));
        (cx.heap
            .adopt_string(referrer.unwrap_or_else(WTFString::empty)))
        .to_js()
    }

    pub(crate) fn get_referrer_policy(&self, cx: &mut JsScope<'_>) -> JSValue {
        JSValue::js_empty_string(cx.global())
    }

    pub(crate) fn get_url(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.ensure_url();
        self.url.get().to_js(cx.global())
    }

    /// Without the host, which would have to be searched for among the headers.
    fn estimated_size_of_url(&self) -> usize {
        let url = self.url.get();
        if url.length() > 0 {
            return url.byte_slice().len();
        }
        AnyRequestContext::get_request(&self.request_context)
            .map_or(0, |req| self.get_protocol().len() + req.url().len())
    }

    #[cfg(debug_assertions)]
    fn size_of_url(&self) -> usize {
        let url = self.url.get();
        if url.length() > 0 {
            return url.byte_slice().len();
        }

        if let Some(req) = self.head() {
            let req_url = Self::request_target_path(req.url());
            if req_url.first() == Some(&b'/') {
                if let Some(host) = req
                    .header(b"host")
                    .filter(|host| Self::is_valid_host_header(host))
                {
                    // With `port: None`, HostFormatter always emits exactly `host`, so the
                    // formatted byte-count is just `host.len()`. Avoid the `core::fmt::write`
                    // vtable dispatch that `bun_fmt::count(format_args!(...))` incurs — this
                    // runs once per request via JSC extra-memory accounting.
                    return self.get_protocol().len() + host.len() + req_url.len();
                }
            }
            return req_url.len();
        }

        0
    }

    pub(crate) fn get_protocol(&self) -> &'static [u8] {
        self.flags.scheme.url_prefix()
    }

    fn request_target_path(target: &[u8]) -> Cow<'_, [u8]> {
        let scheme_len = if strings::has_prefix_case_insensitive(target, b"https://") {
            b"https://".len()
        } else if strings::has_prefix_case_insensitive(target, b"http://") {
            b"http://".len()
        } else {
            return Cow::Borrowed(target);
        };

        let path_start = strings::index_of_char_pos(target, b'/', scheme_len);
        let query_start = strings::index_of_char_pos(target, b'?', scheme_len);
        match (path_start, query_start) {
            (Some(path_start), None) => Cow::Borrowed(&target[path_start..]),
            (Some(path_start), Some(query_start)) if path_start < query_start => {
                Cow::Borrowed(&target[path_start..])
            }
            (_, Some(query_start)) => {
                let mut path = Vec::with_capacity(1 + target.len() - query_start);
                path.push(b'/');
                path.extend_from_slice(&target[query_start..]);
                Cow::Owned(path)
            }
            _ => Cow::Borrowed(b"/"),
        }
    }

    /// RFC 3986 3.2.2 `uri-host [ ":" port ]` byte set. A Host value outside it, or an empty
    /// one, cannot form a URL authority, so `request.url` synthesis falls back to the
    /// configured host instead of pasting the client bytes into the URL.
    pub(crate) fn is_valid_host_header(host: &[u8]) -> bool {
        !host.is_empty()
            && host.iter().all(|&c| {
                c.is_ascii_alphanumeric()
                    || matches!(
                        c,
                        b'-' | b'.'
                            | b'_'
                            | b'~'
                            | b'%'
                            | b'!'
                            | b'$'
                            | b'&'
                            | b'\''
                            | b'('
                            | b')'
                            | b'*'
                            | b'+'
                            | b','
                            | b';'
                            | b'='
                            | b':'
                            | b'['
                            | b']'
                    )
            })
    }

    pub(crate) fn ensure_url(&self) {
        let _locker = self.head_lock.lock();
        if !self.url.get().is_empty() {
            return;
        }

        if let Some(req) = self.head() {
            let req_url = Self::request_target_path(req.url());
            if req_url.first() == Some(&b'/') {
                if let Some(host) = req
                    .header(b"host")
                    .filter(|host| Self::is_valid_host_header(host))
                {
                    // With `port: None`, HostFormatter always emits exactly `host`. Compute the
                    // length and assemble the URL with straight slice copies instead of going
                    // through `core::fmt::write` (which is not monomorphized and shows up in
                    // per-request profiles).
                    let protocol = self.get_protocol();
                    let url_bytelength = protocol.len() + host.len() + req_url.len();

                    #[cfg(debug_assertions)]
                    assert_eq!(self.size_of_url(), url_bytelength);

                    if url_bytelength < 128 {
                        let mut buffer = [0u8; 128];
                        let url = {
                            let mut at = 0;
                            buffer[at..at + protocol.len()].copy_from_slice(protocol);
                            at += protocol.len();
                            buffer[at..at + host.len()].copy_from_slice(host);
                            at += host.len();
                            buffer[at..at + req_url.len()].copy_from_slice(&req_url);
                            at += req_url.len();
                            &buffer[..at]
                        };

                        #[cfg(debug_assertions)]
                        assert_eq!(self.size_of_url(), url.len());

                        if is_canonical_host(host, self.flags.scheme.default_port())
                            && is_canonical_target(&req_url)
                        {
                            self.url.set(BunString::clone_latin1(url));
                            return;
                        }

                        let href = bun_url::href_from_string(&StringView::from_bytes(url));
                        if !href.is_empty() {
                            if core::ptr::eq(href.byte_slice().as_ptr(), url.as_ptr()) {
                                self.url.set(BunString::clone_latin1(&url[..href.length()]));
                            } else {
                                self.url.set(href);
                            }
                        } else {
                            // TODO: what is the right thing to do for invalid URLS?
                            self.url.set(BunString::clone_utf8(url));
                        }

                        return;
                    }

                    if strings::is_all_ascii(host) && strings::is_all_ascii(&req_url) {
                        let (new_url, bytes) =
                            BunString::create_uninitialized_latin1(url_bytelength);
                        self.url.set(new_url);
                        // exact space was counted above
                        let (a, rest) = bytes.split_at_mut(protocol.len());
                        let (b, c) = rest.split_at_mut(host.len());
                        a.copy_from_slice(protocol);
                        b.copy_from_slice(host);
                        c.copy_from_slice(&req_url);
                    } else {
                        // slow path
                        let mut temp_url: Vec<u8> = Vec::with_capacity(url_bytelength);
                        temp_url.extend_from_slice(protocol);
                        temp_url.extend_from_slice(host);
                        temp_url.extend_from_slice(&req_url);
                        // `defer bun.default_allocator.free(temp_url)` → Vec drops at scope end
                        self.url.set(BunString::clone_utf8(&temp_url));
                    }

                    let href = bun_url::href_from_string(self.url.get());
                    // TODO: what is the right thing to do for invalid URLS?
                    if !href.is_empty() {
                        self.url.set(href);
                    }

                    return;
                }
            }

            #[cfg(debug_assertions)]
            assert_eq!(self.size_of_url(), req_url.len());
            self.url.set(BunString::clone_utf8(&req_url));
        }
    }
}

/// Whether the URL parser is known to leave the host of an `http` or `https` URL as it is: names in lowercase letters and IPv4 addresses.
fn is_canonical_host(host: &[u8], default_port: u16) -> bool {
    let (name, port) = match strings::index_of_char(host, b':') {
        Some(colon) => (&host[..colon as usize], Some(&host[colon as usize + 1..])),
        None => (host, None),
    };
    let is_canonical_port = port.is_none_or(|port| {
        let number = (port.iter().take(5)).fold(0, |number, &byte| {
            number * 10 + u32::from(byte.wrapping_sub(b'0'))
        });
        matches!(port, [b'1'..=b'9', ..])
            && port.len() <= 5
            && port.iter().all(u8::is_ascii_digit)
            && u16::try_from(number).is_ok_and(|number| number != default_port)
    });
    if !is_canonical_port {
        return false;
    }

    let is_letter_or_digit = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    let mut previous = b'.';
    let mut start_of_last_label = 0;
    for (at, &byte) in name.iter().enumerate() {
        match byte {
            b'.' | b'-' if is_letter_or_digit(previous) => {}
            _ if is_letter_or_digit(byte) => {}
            _ => return false,
        }
        if previous == b'.' {
            start_of_last_label = at;
        }
        previous = byte;
    }
    if !is_letter_or_digit(previous) {
        return false;
    }
    // A name whose last label begins with a digit may be a number that is written another way.
    name[start_of_last_label].is_ascii_lowercase() || is_canonical_ipv4_address(name)
}

fn is_canonical_ipv4_address(name: &[u8]) -> bool {
    let (mut dots, mut digits, mut number) = (0, 0, 0);
    for &byte in name {
        if byte == b'.' {
            if digits == 0 {
                return false;
            }
            dots += 1;
            (digits, number) = (0, 0);
            continue;
        }
        let has_leading_zero = digits != 0 && number == 0;
        if !byte.is_ascii_digit() || has_leading_zero {
            return false;
        }
        digits += 1;
        number = number * 10 + u32::from(byte - b'0');
        if number > 255 {
            return false;
        }
    }
    dots == 3 && digits != 0
}

/// Whether the URL parser is known to leave `target`, which begins with a `/`, as it is.
fn is_canonical_target(target: &[u8]) -> bool {
    let mut previous = 0;
    let mut is_query = false;
    target.iter().all(|&byte| {
        let is_kept = match byte {
            b'a'..=b'z'
            | b'A'..=b'Z'
            | b'0'..=b'9'
            | b'/'
            | b'-'
            | b'_'
            | b'~'
            | b'!'
            | b'$'
            | b'&'
            | b'('
            | b')'
            | b'*'
            | b'+'
            | b','
            | b';'
            | b'='
            | b':'
            | b'@' => true,
            b'.' => is_query || previous != b'/',
            b'%' => is_query,
            b'?' => {
                is_query = true;
                true
            }
            _ => false,
        };
        previous = byte;
        is_kept
    })
}

/// A Request or Response that nothing has tampered with is copied from its fields, not through its getters.
pub(crate) enum Pristine<'a> {
    Request(bun_jsc::WrapperGuard<'a, Request>),
    Response(bun_jsc::WrapperGuard<'a, Response>),
    No,
}

impl<'a> Pristine<'a> {
    /// `value` is an object.
    #[inline]
    pub(crate) fn of(value: &'a JSValue) -> Self {
        if value.js_type() == bun_jsc::JSType::DOMWrapper {
            return Self::of_wrapper(value);
        }
        Self::No
    }

    #[inline(never)]
    fn of_wrapper(value: &'a JSValue) -> Self {
        if let Some(request) = value.as_direct::<Request>() {
            return Self::Request(request);
        }
        if let Some(response) = value.as_direct::<Response>() {
            return Self::Response(response);
        }
        Self::No
    }
}

/// Returns a copy of the body, or `None` if there is none left to copy.
fn copy_body<T: BodyMixin>(owner: &T, cx: &bun_jsc::JsThread<'_>) -> JsResult<Option<BodyValue>> {
    match owner.get_body_value() {
        BodyValue::Null | BodyValue::Used => Ok(None),
        _ => owner.clone_body_value_via_cached_stream(cx).map(Some),
    }
}

impl Request {
    #[inline]
    fn check_body_stream_ref(&self, global_object: &JSGlobalObject) {
        <Self as BodyMixin>::check_body_stream_ref(self, global_object)
    }

    /// A Request that script made.
    fn from_members(
        url: BunString,
        method: OwnedMethod,
        headers: Option<HeadersRef>,
        signal: Option<AbortSignalRef>,
        body: BodyValue,
        flags: Flags,
    ) -> Request {
        Request {
            url: JsCell::new(url),
            headers: headers.map_or_default(OnceCell::from),
            signal: JsCell::new(signal),
            body: body::hive_alloc(body),
            js_ref: JsRef::empty(),
            method,
            flags,
            request_context: Cell::new(AnyRequestContext::NULL),
            ref_count: Cell::new(1),
            weak_ptr_data: WeakPtrData::EMPTY,
            sharing: Cell::new(Sharing::Owned),
            head_lock: SharedStateLock::new(),
            saved_head: OnceCell::new(),
            reported_estimated_size: Cell::new(0),
        }
    }

    fn construct_into(
        cx: &bun_jsc::JsThread<'_>,
        input: JSValue,
        init: JSValue,
    ) -> JsResult<Request> {
        let global = cx.global();
        if !input.is_cell() {
            return Err(global.throw_type_error(format_args!(
                "Failed to construct 'Request': expected non-empty string or object, got {}",
                if input.is_null() {
                    "null"
                } else if input.is_number() {
                    "number"
                } else if input.is_boolean() {
                    "boolean"
                } else {
                    "undefined"
                }
            )));
        }

        let input_type = input.js_type();
        let mut url = BunString::EMPTY;
        let input = if input_type.is_string_like() || input.is::<bun_jsc::webcore::DOMURL>() {
            url = BunString::from_js(input, global)?;
            None
        } else if input_type.is_object() {
            Some(input)
        } else {
            return Err(global.throw_type_error(format_args!(
                "Failed to construct 'Request': expected non-empty string or object"
            )));
        };
        let init = init.is_object().then_some(init);

        if let (Some(only), None) | (None, Some(only)) = (init, input)
            && let Pristine::Request(request) = Pristine::of(&only)
        {
            return request.cloned(cx, (!url.is_empty()).then_some(url));
        }

        // `new Request()` also copies a Request that is `init`, so the readers below tell the kinds of object apart.
        let sources = InitSources {
            init,
            input: input.map(request_init::Input::Object),
        };

        let body = sources.object_member(|object| {
            let copy = match Pristine::of(&object) {
                Pristine::Request(request) => copy_body(&*request, cx)?,
                Pristine::Response(response) => copy_body(&*response, cx)?,
                Pristine::No => None,
            };
            if copy.is_some() {
                return Ok(copy);
            }
            let Some(value) = object.fast_get(global, bun_jsc::BuiltinName::Body)? else {
                return Ok(None);
            };
            // The spec throws before it extracts the body. "keepalive" is Node's message.
            if ReadableStream::is_readable_stream(value)
                && let Some(keepalive) = object.get(global, "keepalive")?
                && keepalive.to_boolean()
            {
                return Err(global.throw_type_error(format_args!("keepalive")));
            }
            BodyValue::from_js(global, value).map(Some)
        })?;

        if url.is_empty() {
            let member = sources.object_member(|object| {
                if let Pristine::Response(response) = Pristine::of(&object)
                    && !response.url().is_empty()
                {
                    return Ok(Some(response.url().clone()));
                }
                let url = match object.fast_get(global, bun_jsc::BuiltinName::Url)? {
                    Some(value) => BunString::from_js(value, global)?,
                    // Only `input` is converted to a string.
                    None if Some(object) == input && object.implements_to_string(global)? => {
                        BunString::from_js(object, global)?
                    }
                    None => return Ok(None),
                };
                Ok((!url.is_empty()).then_some(url))
            })?;
            if let Some(member) = member {
                url = member;
            }
        }

        let signal = sources.object_member(|object| {
            request_init::signal_member(global, object, || {
                global.throw_type_error(format_args!(
                    "Failed to construct 'Request': signal is not of type AbortSignal."
                ))
            })
        })?;

        // `Some(None)`: an empty list, which still replaces the headers of `input`.
        let headers = sources.object_member(|object| match Pristine::of(&object) {
            Pristine::Request(request) => Ok(Some(request.clone_headers())),
            Pristine::Response(response) => Ok(Some(response.clone_init_headers())),
            Pristine::No => match object.fast_get(global, bun_jsc::BuiltinName::Headers)? {
                Some(value) => HeadersInit::copy_from_js(global, value).map(Some),
                None => Ok(None),
            },
        })?;

        let method = sources.object_member(|object| match Pristine::of(&object) {
            Pristine::Request(request) => Ok(Some(request.method.clone())),
            // A Response has no `method` property, so as `init` it can't set one.
            Pristine::Response(response) => {
                Ok((Some(object) == input).then(|| response.get_method().into()))
            }
            Pristine::No => match object.fast_get(global, bun_jsc::BuiltinName::Method)? {
                Some(value) => method_jsc::request_method_from_js(global, value).map(Some),
                None => Ok(None),
            },
        })?;

        let mut flags = Flags::default();
        if let Some(redirect) = sources.object_member(|object| match Pristine::of(&object) {
            Pristine::Request(request) => Ok(Some(request.flags.redirect)),
            _ => object.get_optional_enum::<FetchRedirect>(global, "redirect"),
        })? {
            flags.redirect = redirect;
        }
        if let Some(cache) = sources.object_member(|object| match Pristine::of(&object) {
            Pristine::Request(request) => Ok(Some(request.flags.cache)),
            _ => object.get_optional_enum::<FetchCacheMode>(global, "cache"),
        })? {
            flags.cache = cache;
        }
        if let Some(mode) = sources.object_member(|object| match Pristine::of(&object) {
            Pristine::Request(request) => Ok(Some(request.flags.mode)),
            _ => object.get_optional_enum::<FetchRequestMode>(global, "mode"),
        })? {
            flags.mode = mode;
        }

        if url.is_empty() {
            return Err(global.throw_type_error(format_args!(
                "Failed to construct 'Request': url is required."
            )));
        }
        let href = bun_url::href_from_string(&url);
        if href.is_empty() {
            let err = global.err_invalid_url(format_args!(
                "Failed to construct 'Request': Invalid URL \"{url}\""
            ));
            return Err(global.throw_value(err));
        }

        let body = body.unwrap_or(BodyValue::Null);
        let mut headers = headers.flatten();
        if let Some(headers) = &mut headers {
            body.put_content_type_default(headers, global)?;
        }

        let req = Self::from_members(
            href,
            method.unwrap_or_else(|| Method::GET.into()),
            headers,
            signal.flatten(),
            body,
            flags,
        );
        req.calculate_estimated_byte_size();
        Ok(req)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        input: JsLocal<'a>,
        init: JsLocal<'a>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let request = Self::construct_into(&cx.js_thread(), input.to_js(), init.to_js())?;
        let request = request.for_script();
        let this_value = structure.create(&cx.heap, request);
        this_value.set_js_ref_weak();
        let this = Self::wrapped_by(this_value);
        this.check_body_stream_ref(cx.global());
        this.keep_stores_of_signal(this_value.to_js(), cx.global());
        this.prepare_for_threads(this_value.to_js(), cx.global());
        Ok(this_value)
    }

    pub(crate) fn do_clone(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        self.throw_if_body_unusable(global_this)?;
        if self.sharing.get() == Sharing::Shared {
            return self.clone_shared(this_value.to_js(), &cx);
        }
        self.clone_owned(this_value.to_js(), &cx)
    }

    #[inline(never)]
    fn clone_shared(&self, wrapper: JSValue, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        if !self.get_body_value().yields_bytes_once() {
            self.get_body_value().to_blob_if_possible();
            return Ok(self.snapshot(cx.global()));
        }
        let owned = js::from_js(&wrapper).expect("it is shared and locked");
        owned.clone_owned(owned.to_js(), cx)
    }

    #[inline(always)]
    fn clone_owned(&self, wrapper: JSValue, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        let global_this = cx.global();
        let js_wrapper = self.cloned(cx, None)?.for_script().to_js(global_this);
        self.sync_cloned_body_stream_caches(wrapper, js_wrapper, global_this);
        Ok(js_wrapper)
    }

    /// A copy with its own headers and body, at `url` if there is one.
    #[inline(always)]
    fn cloned(&self, cx: &bun_jsc::JsThread<'_>, url: Option<BunString>) -> JsResult<Request> {
        // With threads, `url` can only be tested under the lock.
        if js_threads::enabled() || self.url.get().is_empty() {
            self.ensure_url();
        }
        let body = self.clone_body_value_via_cached_stream(cx)?;
        let headers = self.clone_headers();
        Ok(Self::from_members(
            url.unwrap_or_else(|| self.url.get().clone()),
            self.method.clone(),
            headers,
            self.abort_signal(),
            body,
            self.flags,
        ))
    }

    pub(crate) fn clone(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<Request> {
        self.cloned(cx, None)
    }
}

impl Request {
    pub(crate) fn init(
        method: Method,
        request_context: AnyRequestContext,
        scheme: HttpScheme,
        signal: Option<AbortSignalRef>,
        body: BodyHiveHandle,
    ) -> Request {
        Request {
            url: JsCell::new(BunString::EMPTY),
            headers: OnceCell::new(),
            signal: JsCell::new(signal),
            body,
            js_ref: JsRef::empty(),
            method: method.into(),
            flags: Flags {
                scheme,
                ..Flags::default()
            },
            request_context: Cell::new(request_context),
            ref_count: Cell::new(1),
            weak_ptr_data: WeakPtrData::EMPTY,
            sharing: Cell::new(Sharing::Owned),
            head_lock: SharedStateLock::new(),
            saved_head: OnceCell::new(),
            reported_estimated_size: Cell::new(0),
        }
    }
}
