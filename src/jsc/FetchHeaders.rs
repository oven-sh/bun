use crate::webcore_types::BodyFacts;
use crate::{JSGlobalObject, JSValue, JsResult, WrapperGuard, host_fn};
use bun_core::ffi::FfiSlice;
use bun_core::{EncodedSlice, String as BunString, StringPointer};
use bun_http_types::ETag::{HeaderEntryColumns as _, Headers};
use bun_uws::{AnyResponse, ErasedResponse, ResponseKind};

bun_opaque::opaque_handle! {
    /// Opaque C++ `WebCore::FetchHeaders` handle (ref-counted on the C++ side; see `HeadersRef`).
    pub struct FetchHeaders;
    pub struct RawHeadersInit;
}

// `FetchHeaders`/`JSGlobalObject` are opaque `UnsafeCell`-backed ZST
// handles, so `&T` is ABI-identical to a non-null `*const T` and C++ mutating
// header storage / VM state through them is interior mutation invisible to
// Rust. `EncodedSlice` and `String` (`BunString`) are plain `#[repr(C)]` structs;
// `&`/`&mut` refs to them at the FFI boundary are sound (C++ reads/writes
// only the named struct).
// Shims that traffic only in such refs + scalars are declared `safe fn`; those
// that take raw `*mut c_void` / unsized `*mut StringPointer` arrays / `deref`
// (which may free) keep their `unsafe fn` body.
unsafe extern "C" {
    safe fn WebCore__FetchHeaders__cast_(value0: JSValue) -> *mut FetchHeaders;
    safe fn WebCore__FetchHeaders__castAsInit(value0: JSValue) -> *mut FetchHeaders;
    safe fn WebCore__FetchHeaders__cloneThis(
        arg0: &FetchHeaders,
        arg1: &JSGlobalObject,
    ) -> Option<HeadersRef>;
    fn WebCore__FetchHeaders__copyTo(
        arg0: &FetchHeaders,
        arg1: *mut StringPointer,
        arg2: *mut StringPointer,
        arg3: u32,
        arg4: *mut u8,
        arg5: u32,
    );
    safe fn WebCore__FetchHeaders__count(
        arg0: &FetchHeaders,
        arg1: &mut u32,
        arg2: &mut u32,
    ) -> bool;
    safe fn WebCore__FetchHeaders__createEmpty() -> HeadersRef;
    // safe: C++ asserts that `names` and `values` pair up and lie within `buf`.
    safe fn WebCore__FetchHeaders__createFromHeaders(
        names: FfiSlice<'_, StringPointer>,
        values: FfiSlice<'_, StringPointer>,
        buf: FfiSlice<'_>,
    ) -> HeadersRef;
    safe fn WebCore__FetchHeaders__createFromUWS(arg1: &bun_uws::Request) -> HeadersRef;
    fn WebCore__FetchHeaders__deref(arg0: *mut FetchHeaders);
    safe fn WebCore__FetchHeaders__fastGet_(arg0: &FetchHeaders, arg1: u8, arg2: &mut EncodedSlice);
    safe fn WebCore__FetchHeaders__fastHas_(arg0: &FetchHeaders, arg1: u8) -> bool;
    safe fn WebCore__FetchHeaders__fastRemove_(arg0: &mut FetchHeaders, arg1: u8);
    safe fn WebCore__FetchHeaders__bodyFacts(arg0: &FetchHeaders) -> u8;
    safe fn WebCore__FetchHeaders__setBodyFacts(arg0: &mut FetchHeaders, arg1: u8);
    safe fn WebCore__FetchHeaders__get_(
        arg0: &FetchHeaders,
        arg1: &EncodedSlice,
        arg2: &mut EncodedSlice,
        arg3: &JSGlobalObject,
    );
    safe fn WebCore__FetchHeaders__isEmpty(arg0: &FetchHeaders) -> bool;
    safe fn WebCore__FetchHeaders__toJS(arg0: &FetchHeaders, arg1: &JSGlobalObject) -> JSValue;
    safe fn WebCore__FetchHeaders__toUWSResponse<'r>(
        arg0: &FetchHeaders,
        kind: ResponseKind<'r>,
        arg2: ErasedResponse<'r>,
    );
    safe fn WebCore__FetchHeaders__toUWSResponseForWebSocketUpgrade<'r>(
        arg0: &FetchHeaders,
        kind: ResponseKind<'r>,
        arg1: ErasedResponse<'r>,
    );
    safe fn WebCore__FetchHeaders__createFromH3(arg0: &bun_uws::H3::Request) -> HeadersRef;

    safe fn WebCore__FetchHeaders__createFromJS(
        arg0: &JSGlobalObject,
        arg1: JSValue,
    ) -> Option<HeadersRef>;

    safe fn WebCore__FetchHeaders__createFromInit(
        global: &JSGlobalObject,
        init: HeadersInit,
    ) -> Option<HeadersRef>;
    safe fn WebCore__HeadersInit__fromJS(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> Option<HeadersInit>;
    safe fn WebCore__HeadersInit__copyOf(headers: &FetchHeaders) -> HeadersInit;
    fn WebCore__HeadersInit__delete(init: *mut RawHeadersInit);
    safe fn WebCore__isValidHTTPHeaderValue(value: &BunString) -> bool;

    safe fn WebCore__FetchHeaders__put(
        this: &mut FetchHeaders,
        name_: HTTPHeaderName,
        value: &BunString,
        global: &JSGlobalObject,
    );
}

bun_opaque::owned_handle! {
    /// Owns one ref on a `WebCore::FetchHeaders`. Not `Clone`: `clone_this()` makes a deep copy.
    pub HeadersRef(FetchHeaders) => #[inline] WebCore__FetchHeaders__deref;
    /// Names and values that have been read from script and are yet to be validated.
    pub HeadersInit(RawHeadersInit) => WebCore__HeadersInit__delete;
}

impl HeadersInit {
    /// `(sequence<sequence<ByteString>> or record<ByteString, ByteString>)` of WebIDL.
    pub fn from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<Self> {
        crate::call_null_is_throw(global, || WebCore__HeadersInit__fromJS(global, value))
    }

    /// The names keep their case.
    pub fn copy_of(headers: &FetchHeaders) -> Self {
        WebCore__HeadersInit__copyOf(headers)
    }
}

/// <https://fetch.spec.whatwg.org/#header-value>
pub fn is_valid_header_value(value: &BunString) -> bool {
    WebCore__isValidHTTPHeaderValue(value)
}

impl core::ops::DerefMut for HeadersRef {
    #[inline]
    fn deref_mut(&mut self) -> &mut FetchHeaders {
        // SAFETY: `self` owns a ref. `FetchHeaders` is zero-sized in Rust, so the `&mut` aliases nothing.
        unsafe { self.0.as_mut() }
    }
}

impl HeadersRef {
    /// Construct a `Headers` object from a JSValue.
    ///
    /// This can be:
    /// -  Array<[String, String]>
    /// -  Record<String, String>.
    ///
    /// Throws an exception if invalid.
    ///
    /// If empty, returns null.
    pub fn create_from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<Option<Self>> {
        host_fn::from_js_host_call_generic(global, || {
            WebCore__FetchHeaders__createFromJS(global, value)
        })
    }

    pub fn create_from_init(global: &JSGlobalObject, init: HeadersInit) -> JsResult<Self> {
        crate::call_null_is_throw(global, || {
            WebCore__FetchHeaders__createFromInit(global, init)
        })
    }

    pub fn create_from_uws(uws_request: &bun_uws::Request) -> Self {
        WebCore__FetchHeaders__createFromUWS(uws_request)
    }

    pub fn create_from_h3(h3_request: &bun_uws::H3::Request) -> Self {
        WebCore__FetchHeaders__createFromH3(h3_request)
    }

    pub fn create_empty() -> Self {
        WebCore__FetchHeaders__createEmpty()
    }

    pub fn create_from_headers(headers: &Headers) -> Self {
        WebCore__FetchHeaders__createFromHeaders(
            headers.entries.items_name().into(),
            headers.entries.items_value().into(),
            headers.buf.as_slice().into(),
        )
    }
}

impl FetchHeaders {
    pub fn put_default(
        &mut self,
        name_: HTTPHeaderName,
        value: &BunString,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        if self.fast_has(name_) {
            return Ok(());
        }

        self.put(name_, value, global)
    }

    pub fn is_empty(&self) -> bool {
        WebCore__FetchHeaders__isEmpty(self)
    }

    pub fn to_uws_response(&self, res: AnyResponse) {
        res.with_erased(|kind, res| WebCore__FetchHeaders__toUWSResponse(self, kind, res))
    }

    /// For the response that accepts a WebSocket: the 101 of HTTP/1.1, or the 200 to an Extended CONNECT. Skips headers that `upgrade()` writes.
    pub fn to_uws_response_for_websocket_upgrade(&self, res: AnyResponse) {
        res.with_erased(|kind, res| {
            WebCore__FetchHeaders__toUWSResponseForWebSocketUpgrade(self, kind, res)
        })
    }

    /// `value`'s tag carries its encoding, and a `WTFStringImpl`-tagged value
    /// is ref'd by the C++ side instead of copied character-by-character.
    pub fn put(
        &mut self,
        name_: HTTPHeaderName,
        value: &BunString,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        host_fn::from_js_host_call_generic(global, || {
            WebCore__FetchHeaders__put(self, name_, value, global)
        })
    }

    pub(crate) fn get_(
        &self,
        name_: &EncodedSlice,
        out: &mut EncodedSlice,
        global: &JSGlobalObject,
    ) {
        WebCore__FetchHeaders__get_(self, name_, out, global)
    }

    pub fn get(&self, name_: &[u8], global: &JSGlobalObject) -> Option<EncodedSlice<'_>> {
        let mut out = EncodedSlice::EMPTY;
        self.get_(&EncodedSlice::latin1(name_), &mut out, global);
        if !out.is_empty() {
            // Returns the EncodedSlice view (borrows C++-owned header
            // storage); caller may `.slice()` it. Returning `&[u8]` directly
            // would borrow the local `out`, not the underlying buffer.
            return Some(out);
        }

        None
    }

    pub fn fast_has(&self, name_: HTTPHeaderName) -> bool {
        self.fast_has_(name_ as u8)
    }

    pub fn fast_get(&self, name_: HTTPHeaderName) -> Option<EncodedSlice<'_>> {
        let mut str = EncodedSlice::EMPTY;
        self.fast_get_(name_ as u8, &mut str);
        if str.is_empty() {
            return None;
        }

        Some(str)
    }

    pub fn fast_has_(&self, name_: u8) -> bool {
        WebCore__FetchHeaders__fastHas_(self, name_)
    }

    pub(crate) fn fast_get_(&self, name_: u8, str: &mut EncodedSlice) {
        WebCore__FetchHeaders__fastGet_(self, name_, str)
    }

    pub fn fast_remove(&mut self, header: HTTPHeaderName) {
        self.fast_remove_(header as u8)
    }

    pub(crate) fn fast_remove_(&mut self, header: u8) {
        WebCore__FetchHeaders__fastRemove_(self, header)
    }

    /// The facts of the body of the `fetch()` response that this list is from.
    pub fn body_facts(&self) -> BodyFacts {
        BodyFacts::from_bits_truncate(WebCore__FetchHeaders__bodyFacts(self))
    }

    pub fn set_body_facts(&mut self, facts: BodyFacts) {
        WebCore__FetchHeaders__setBodyFacts(self, facts.bits())
    }

    pub fn cast(value: &JSValue) -> Option<WrapperGuard<'_, FetchHeaders>> {
        // SAFETY: a `JSFetchHeaders` owns a ref on its `FetchHeaders`, which is zero-sized in Rust.
        unsafe { WrapperGuard::new(value, WebCore__FetchHeaders__cast_(*value)) }
    }

    /// [`Self::cast`] for a HeadersInit. Returns `None` if `Symbol.iterator` isn't `Headers.prototype.entries`.
    pub fn cast_as_init(value: &JSValue) -> Option<WrapperGuard<'_, FetchHeaders>> {
        // SAFETY: as in `cast`.
        unsafe { WrapperGuard::new(value, WebCore__FetchHeaders__castAsInit(*value)) }
    }

    pub fn to_js(&self, global_this: &JSGlobalObject) -> JSValue {
        WebCore__FetchHeaders__toJS(self, global_this)
    }

    /// Returns the header count and the total size of all names and values in bytes, or `None` if
    /// the size exceeds `u32::MAX`.
    pub fn count(&self) -> Option<(u32, u32)> {
        let (mut names, mut buf_len) = (0, 0);
        WebCore__FetchHeaders__count(self, &mut names, &mut buf_len).then_some((names, buf_len))
    }

    pub fn clone_this(&self, global: &JSGlobalObject) -> JsResult<Option<HeadersRef>> {
        host_fn::from_js_host_call_generic(global, || {
            WebCore__FetchHeaders__cloneThis(self, global)
        })
    }

    /// Aborts if `names`, `values` or `buf` is smaller than what `count()` reported.
    pub fn copy_to(
        &self,
        names: &mut [StringPointer],
        values: &mut [StringPointer],
        buf: &mut [u8],
    ) {
        // Clamping a longer slice is fine because C++ writes at most `u32::MAX` entries or bytes.
        let columns = u32::try_from(names.len().min(values.len())).unwrap_or(u32::MAX);
        let buf_len = u32::try_from(buf.len()).unwrap_or(u32::MAX);
        // SAFETY: C++ asserts that it writes at most `columns` entries and `buf_len` bytes.
        unsafe {
            WebCore__FetchHeaders__copyTo(
                self,
                names.as_mut_ptr(),
                values.as_mut_ptr(),
                columns,
                buf.as_mut_ptr(),
                buf_len,
            )
        }
    }
}

// Canonical enum lives in `bun_http_types::Method::HeaderName` (same 92
// `#[repr(u8)]` discriminants mirroring WebCore's `HTTPHeaderNames.in`). The
// `WebCore__FetchHeaders__put` extern decl above and the `fast_*` methods take
// it by value, so the re-export is ABI-transparent.
pub use bun_http_types::Method::HeaderName as HTTPHeaderName;
