use core::ffi::c_int;

use crate::jsc::{self, JSGlobalObject, JSValue, JsResult};
use bun_core::ZStr;
use bun_core::{self, Utf8Bytes, Utf8WithString, fmt as bun_fmt, strings};
use bun_jsc::StringJsc as _;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope, StringOrJsBytes};
pub(crate) use bun_jsc::{ThreadIsolated, ThreadIsolatedArg};
use bun_paths::{MAX_PATH_BYTES, NameTooLong, OSPath, Path};
use bun_sys::{self, Fd, IoVec, IoVecMut, Mode, O};

use crate::node::util::validators;
use crate::webcore::{Blob, Request, Response};

use jsc::PinnedArrayBuffer;

// `jsc.ArgumentsSlice` — cursor over CallFrame args.
pub(crate) use jsc::ArgumentsSlice;

// LAYERING: `Fd::{from_js,from_js_validated,to_js}` are provided by the
// canonical `bun_sys_jsc::FdJsc` extension trait (full range/type
// validation). Re-exported so existing
// `crate::node::types::FdJsc` import paths keep resolving.
pub(crate) use bun_sys_jsc::FdJsc;

/// `bun_runtime`-tier required-argument helper layered on `FdJsc`. Collapses
/// the `next_eat → from_js_validated → ok_or_else(throw_invalid_fd_error)`
/// boilerplate repeated 12× across `node_fs.rs::args::*::from_js`.
pub(crate) trait FdArgExt: FdJsc {
    #[inline]
    fn from_js_required(ctx: &JSGlobalObject, arguments: &mut ArgumentsSlice) -> JsResult<Self> {
        let fd_value = arguments.next_eat().unwrap_or(JSValue::UNDEFINED);
        Self::from_js_validated(fd_value, ctx)?.ok_or_else(|| {
            if let Some(number) = fd_value.get_number() {
                return ctx
                    .err(
                        jsc::ErrorCode::OUT_OF_RANGE,
                        format_args!(
                            "The value of \"fd\" is out of range. It must be an integer. Received {}",
                            bun_fmt::double(number)
                        ),
                    )
                    .throw();
            }
            ctx.throw_invalid_argument_type_value(b"fd", b"number", fd_value)
        })
    }
}
impl FdArgExt for Fd {}

/// For the argument that `PathLike::from_js` left at the head of `arguments`.
#[cold]
pub(crate) fn throw_invalid_path_type(
    ctx: &JSGlobalObject,
    arguments: &mut ArgumentsSlice,
    name: &str,
) -> jsc::JsError {
    ctx.throw_invalid_argument_type_value(
        name,
        b"string or an instance of Buffer or URL",
        arguments.next().unwrap_or(JSValue::UNDEFINED),
    )
}

// LAYERING: `bun_sys::SystemError → JSValue` bridge (reshapes the T1 data
// struct into the `#[repr(C)]` FFI layout and forwards to C++). Re-exported so
// `system_error.to_error_instance(ctx)` resolves via the canonical impl.
pub(crate) use bun_sys_jsc::SystemErrorJsc;

// ──────────────────────────────────────────────────────────────────────────

/// Whether a call is serviced on the JS thread before it returns (`Sync`) or
/// handed to the thread pool (`Async`). A few FS operations take a different
/// path per flavor (the scratch buffer of a file read, recursive `readdir`), and
/// the arguments parsed for an async call must outlive it off the JS thread:
/// strings are copied or re-referenced thread-safely, buffers are pinned and
/// GC-rooted until the parsed value drops ([`PinnedArrayBuffer`]).
#[derive(Copy, Clone, PartialEq, Eq, core::marker::ConstParamTy)]
pub(crate) enum Flavor {
    Sync,
    Async,
}

/// Whether a `String` wrapper object (`new String("..")`) counts as a string
/// when parsing a string-or-buffer argument. Node's `fs.writeFile` family
/// rejects wrapper objects; everything else unwraps them.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum StringObjects {
    Allow,
    /// Only primitive strings match; a wrapper object parses as "not a string
    /// or buffer", so the caller throws its own type error.
    Reject,
}

// ──────────────────────────────────────────────────────────────────────────

pub(crate) enum BlobOrStringOrBuffer {
    Blob(Box<Blob>),
    StringOrBuffer(StringOrBuffer<'static>),
}

impl AsRef<[u8]> for BlobOrStringOrBuffer {
    fn as_ref(&self) -> &[u8] {
        self.slice()
    }
}

impl BlobOrStringOrBuffer {
    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            Self::Blob(blob) => blob.shared_view(),
            Self::StringOrBuffer(str) => str.slice(),
        }
    }

    pub(crate) fn from_js(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> JsResult<Option<BlobOrStringOrBuffer>> {
        // Check StringOrBuffer first because it's more common and cheaper.
        if let Some(str) = StringOrBuffer::from_js(global, value)? {
            return Ok(Some(Self::StringOrBuffer(str)));
        }
        let Some(blob) = value.as_class_ref::<Blob>() else {
            return Ok(None);
        };
        if blob.needs_to_read_file() {
            return Err(
                global.throw_invalid_arguments(format_args!("File blob cannot be used here"))
            );
        }
        Ok(Some(Self::Blob(Box::new(blob.dupe()))))
    }

    pub(crate) fn from_js_with_encoding_value_allow_request_response(
        global: &JSGlobalObject,
        value: JSValue,
        encoding_value: JSValue,
        allow_request_response: bool,
    ) -> JsResult<Option<BlobOrStringOrBuffer>> {
        match value.js_type() {
            jsc::JSType::DOMWrapper => {
                if let Some(blob) = value.as_class_ref::<Blob>() {
                    return Ok(Some(Self::Blob(Box::new(blob.dupe()))));
                }
                if allow_request_response {
                    if let Some(request) = value.as_class_ref::<Request>() {
                        let body_value = request.get_body_value();
                        body_value.to_blob_if_possible();

                        if let Some(mut any_blob) = body_value.try_use_as_any_blob() {
                            return Ok(Some(Self::Blob(Box::new(any_blob.to_blob()))));
                        }

                        return Err(global.throw_invalid_arguments(format_args!(
                            "Only buffered Request/Response bodies are supported for now.",
                        )));
                    }

                    if let Some(response) = value.as_class_ref::<Response>() {
                        let body_value = response.get_body_value();
                        body_value.to_blob_if_possible();

                        if let Some(mut any_blob) = body_value.try_use_as_any_blob() {
                            return Ok(Some(Self::Blob(Box::new(any_blob.to_blob()))));
                        }

                        return Err(global.throw_invalid_arguments(format_args!(
                            "Only buffered Request/Response bodies are supported for now.",
                        )));
                    }
                }
            }
            _ => {}
        }

        match StringOrBuffer::from_js_with_encoding_value_allow_string_object(
            global,
            value,
            encoding_value,
            StringObjects::Allow,
        )? {
            Some(s) => Ok(Some(Self::StringOrBuffer(s))),
            None => Ok(None),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────

/// Parsed from JS it is `StringOrBuffer<'static>`; `Utf8` may instead borrow
/// Rust-side bytes for a synchronous call ([`StringOrBuffer::borrowed`]).
pub(crate) enum StringOrBuffer<'a> {
    String(Utf8WithString),
    ThreadIsolatedString(Utf8WithString),
    Utf8(Utf8Bytes<'a>),
    /// A JS buffer borrowed for a synchronous call.
    Buffer(jsc::ArrayBuffer),
    /// A JS buffer parsed for an async call: pinned and GC-rooted until this drops.
    PinnedBuffer(PinnedArrayBuffer),
}

impl Default for StringOrBuffer<'_> {
    fn default() -> Self {
        Self::EMPTY
    }
}

impl<'a> StringOrBuffer<'a> {
    pub(crate) const EMPTY: Self = StringOrBuffer::Utf8(Utf8Bytes::EMPTY);

    #[inline]
    pub(crate) fn borrowed(bytes: &'a [u8]) -> StringOrBuffer<'a> {
        StringOrBuffer::Utf8(Utf8Bytes::Borrowed(bytes))
    }

    #[inline]
    pub(crate) fn owned(bytes: Vec<u8>) -> StringOrBuffer<'static> {
        StringOrBuffer::Utf8(Utf8Bytes::Owned(bytes))
    }

    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            Self::String(str) => str.slice(),
            Self::ThreadIsolatedString(str) => str.slice(),
            Self::Utf8(str) => str.slice(),
            Self::Buffer(buffer) => buffer.slice(),
            Self::PinnedBuffer(buffer) => buffer.slice(),
        }
    }
}

// SAFETY: `Flavor::Async` yields `ThreadIsolatedString` / `Utf8` / `PinnedBuffer` only.
unsafe impl ThreadIsolatedArg for StringOrBuffer<'static> {}

impl StringOrBuffer<'static> {
    /// Rust-owned bytes for a work-pool job.
    #[inline]
    pub(crate) fn owned_isolated(bytes: Vec<u8>) -> ThreadIsolated<Self> {
        // SAFETY: owned bytes only.
        unsafe { ThreadIsolated::new(Self::owned(bytes)) }
    }

    /// `value` is ArrayBuffer-like (the caller checked): borrowed for `Sync`,
    /// [`PinnedArrayBuffer::root_read_only`] for `Async`.
    pub(crate) fn buffer_from_js(
        global: &JSGlobalObject,
        value: JSValue,
        flavor: Flavor,
    ) -> JsResult<Self> {
        if flavor == Flavor::Sync {
            return Ok(Self::Buffer(jsc::ArrayBuffer::from_typed_array(
                global, value,
            )));
        }
        match PinnedArrayBuffer::root_read_only(global, value) {
            Some(buffer) => Ok(Self::PinnedBuffer(buffer)),
            None => Err(global.throw_out_of_memory()),
        }
    }

    pub(crate) fn from_js_to_owned_slice(
        global_object: &JSGlobalObject,
        value: JSValue,
    ) -> JsResult<Vec<u8>> {
        if let Some(array_buffer) = value.as_array_buffer(global_object) {
            let bytes = array_buffer.byte_slice();
            global_object
                .vm()
                .report_extra_memory(array_buffer.len as usize);
            return Ok(bytes.to_vec());
        }

        let str = bun_core::String::from_js(value, global_object)?;

        let result = str.to_owned_slice();
        global_object.vm().report_extra_memory(result.len());
        Ok(result)
    }

    /// Out-param core of [`from_js_maybe_async`]. Writes the decoded payload
    /// directly into `*out` and returns
    /// `Ok(true)` on success, `Ok(false)` if `value` is not a string/buffer
    /// type. `*out` is left untouched on `Ok(false)` / `Err`.
    #[inline]
    fn from_js_maybe_async_into(
        out: &mut Self,
        global: &JSGlobalObject,
        value: JSValue,
        flavor: Flavor,
        string_objects: StringObjects,
    ) -> JsResult<bool> {
        use jsc::JSType;
        match value.js_type() {
            str_type @ (JSType::String | JSType::StringObject | JSType::DerivedStringObject) => {
                if string_objects == StringObjects::Reject && str_type != JSType::String {
                    return Ok(false);
                }
                let str = bun_core::String::from_js(value, global)?;
                *out = if flavor == Flavor::Async {
                    shared_or_utf8(
                        global,
                        str.into_utf8_with_string_thread_isolated(),
                        Self::ThreadIsolatedString,
                        Self::Utf8,
                    )
                } else {
                    Self::String(str.into_utf8_with_string())
                };
                Ok(true)
            }

            JSType::ArrayBuffer
            | JSType::Int8Array
            | JSType::Uint8Array
            | JSType::Uint8ClampedArray
            | JSType::Int16Array
            | JSType::Uint16Array
            | JSType::Int32Array
            | JSType::Uint32Array
            | JSType::Float32Array
            | JSType::Float16Array
            | JSType::Float64Array
            | JSType::BigInt64Array
            | JSType::BigUint64Array
            | JSType::DataView => {
                *out = Self::buffer_from_js(global, value, flavor)?;
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    #[inline]
    pub(crate) fn from_js_maybe_async(
        global: &JSGlobalObject,
        value: JSValue,
        flavor: Flavor,
        string_objects: StringObjects,
    ) -> JsResult<Option<Self>> {
        let mut out = Self::EMPTY;
        if Self::from_js_maybe_async_into(&mut out, global, value, flavor, string_objects)? {
            Ok(Some(out))
        } else {
            Ok(None)
        }
    }

    #[inline]
    pub(crate) fn from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<Option<Self>> {
        Self::from_js_maybe_async(global, value, Flavor::Sync, StringObjects::Allow)
    }

    /// Like [`from_js`](Self::from_js), but copies a buffer that
    /// [`can_change_under_borrow`](jsc::ArrayBuffer::can_change_under_borrow).
    /// Use it for parsers that read a byte more than once.
    pub(crate) fn from_js_stable(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> JsResult<Option<Self>> {
        let parsed = Self::from_js(global, value)?;
        if let Some(Self::Buffer(buffer)) = &parsed
            && buffer.can_change_under_borrow()
        {
            return match buffer.try_copy_bytes() {
                Some(copy) => Ok(Some(Self::owned(copy))),
                None => Err(global.throw_out_of_memory()),
            };
        }
        Ok(parsed)
    }

    /// For a work-pool job that reads the bytes.
    #[inline]
    pub(crate) fn thread_isolated_string(
        global: &JSGlobalObject,
        str: bun_core::String,
    ) -> ThreadIsolated<Self> {
        let isolated = shared_or_utf8(
            global,
            str.into_utf8_with_string_thread_isolated(),
            Self::ThreadIsolatedString,
            Self::Utf8,
        );
        // SAFETY: `ThreadIsolatedString` or `Utf8`.
        unsafe { ThreadIsolated::new(isolated) }
    }

    #[inline]
    pub(crate) fn from_js_with_encoding(
        global: &JSGlobalObject,
        value: JSValue,
        encoding: Encoding,
    ) -> JsResult<Option<Self>> {
        Self::from_js_with_encoding_maybe_async(
            global,
            value,
            encoding,
            Flavor::Sync,
            StringObjects::Allow,
        )
    }

    /// Out-param core of [`from_js_with_encoding_maybe_async`]. Writes into
    /// `*out` and returns `Ok(true)` on success, `Ok(false)` for not-a-
    /// string-or-buffer. See [`from_js_maybe_async_into`] for rationale.
    #[inline]
    fn from_js_with_encoding_maybe_async_into(
        out: &mut Self,
        global: &JSGlobalObject,
        value: JSValue,
        encoding: Encoding,
        flavor: Flavor,
        string_objects: StringObjects,
    ) -> JsResult<bool> {
        if value.is_cell() && value.js_type().is_array_buffer_like() {
            *out = Self::buffer_from_js(global, value, flavor)?;
            return Ok(true);
        }

        if encoding == Encoding::Utf8 {
            return Self::from_js_maybe_async_into(out, global, value, flavor, string_objects);
        }

        if value.is_string() {
            let str = bun_core::String::from_js(value, global)?;
            if str.is_empty() {
                return Self::from_js_maybe_async_into(out, global, value, flavor, string_objects);
            }

            *out = Self::encoded(global, &str, encoding);
            return Ok(true);
        }

        Ok(false)
    }

    fn encoded(global: &JSGlobalObject, str: &bun_core::String, encoding: Encoding) -> Self {
        use crate::webcore::encoding::BunStringEncode as _;
        let encoded = str.encode(encoding);
        global.vm().report_extra_memory(encoded.len());
        Self::owned(encoded)
    }

    /// For a synchronous call: a string encoded as `encoding`, a buffer borrowed.
    #[inline]
    pub(crate) fn from_string_or_js_bytes(
        global: &JSGlobalObject,
        value: StringOrJsBytes<'_>,
        encoding: Encoding,
    ) -> Self {
        match value {
            StringOrJsBytes::Bytes(bytes) => {
                Self::Buffer(jsc::ArrayBuffer::from_typed_array(global, bytes.to_js()))
            }
            StringOrJsBytes::String(str) if encoding == Encoding::Utf8 || str.is_empty() => {
                Self::String(str.into_utf8_with_string())
            }
            StringOrJsBytes::String(str) => Self::encoded(global, &str, encoding),
        }
    }

    #[inline]
    pub(crate) fn from_js_with_encoding_maybe_async(
        global: &JSGlobalObject,
        value: JSValue,
        encoding: Encoding,
        flavor: Flavor,
        string_objects: StringObjects,
    ) -> JsResult<Option<Self>> {
        let mut out = Self::EMPTY;
        if Self::from_js_with_encoding_maybe_async_into(
            &mut out,
            global,
            value,
            encoding,
            flavor,
            string_objects,
        )? {
            Ok(Some(out))
        } else {
            Ok(None)
        }
    }

    pub(crate) fn from_js_with_encoding_value_allow_string_object(
        global: &JSGlobalObject,
        value: JSValue,
        encoding_value: JSValue,
        string_objects: StringObjects,
    ) -> JsResult<Option<Self>> {
        // Bytes have no encoding, and node:net names one ("buffer") with every chunk. Anything but a string is still coerced.
        let names_no_encoding = !encoding_value.is_cell()
            || (encoding_value.is_string()
                && value.is_cell()
                && value.js_type().is_array_buffer_like());
        let encoding = if names_no_encoding {
            Encoding::Utf8
        } else {
            Encoding::from_js(encoding_value, global)?.unwrap_or(Encoding::Utf8)
        };
        Self::from_js_with_encoding_maybe_async(
            global,
            value,
            encoding,
            Flavor::Sync,
            string_objects,
        )
    }
}

// String encoding — see `crate::webcore::encoding::BunStringEncode`.

// ──────────────────────────────────────────────────────────────────────────

/// https://github.com/nodejs/node/blob/master/lib/buffer.js#L587
/// See `webcore::encoding` for encoding and decoding functions.
/// must match src/jsc/bindings/BufferEncodingType.h
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Hash, strum::IntoStaticStr)]
pub enum Encoding {
    Utf8,
    Ucs2,
    Utf16le,
    Latin1,
    Ascii,
    Base64,
    Base64url,
    Hex,

    /// Refer to the buffer's encoding
    Buffer,
}

bun_core::comptime_string_map! {
    /// Buffer encoding names → [`Encoding`]. Looked up case-insensitively
    /// ([`Encoding::from`]), so keys must stay lowercase.
    static ENCODING_MAP: Encoding = {
        b"hex" => Encoding::Hex,
        b"utf8" => Encoding::Utf8,
        b"ucs2" => Encoding::Utf16le,
        b"utf-8" => Encoding::Utf8,
        b"ucs-2" => Encoding::Utf16le,
        b"ascii" => Encoding::Ascii,
        b"base64" => Encoding::Base64,
        b"binary" => Encoding::Latin1,
        b"latin1" => Encoding::Latin1,
        b"buffer" => Encoding::Buffer,
        b"utf16le" => Encoding::Utf16le,
        b"utf-16le" => Encoding::Utf16le,
        b"utf16-le" => Encoding::Utf16le,
        b"base64url" => Encoding::Base64url,
    };
}

impl From<Encoding> for bun_core::NodeEncoding {
    fn from(e: Encoding) -> Self {
        // Both enums are `#[repr(u8)]` with identical discriminant order
        // (Utf8, Ucs2, Utf16le, Latin1, Ascii, Base64, Base64url, Hex, Buffer).
        match e {
            Encoding::Utf8 => Self::Utf8,
            Encoding::Ucs2 => Self::Ucs2,
            Encoding::Utf16le => Self::Utf16le,
            Encoding::Latin1 => Self::Latin1,
            Encoding::Ascii => Self::Ascii,
            Encoding::Base64 => Self::Base64,
            Encoding::Base64url => Self::Base64url,
            Encoding::Hex => Self::Hex,
            Encoding::Buffer => Self::Buffer,
        }
    }
}

impl From<bun_core::NodeEncoding> for Encoding {
    fn from(e: bun_core::NodeEncoding) -> Self {
        // Reverse of the impl above — both enums are `#[repr(u8)]` with identical
        // discriminant order; required so `webcore::encoding::{to_string,to_bun_string}`'s
        // `impl Into<Encoding>` bound accepts `bun_core::NodeEncoding` directly.
        match e {
            bun_core::NodeEncoding::Utf8 => Self::Utf8,
            bun_core::NodeEncoding::Ucs2 => Self::Ucs2,
            bun_core::NodeEncoding::Utf16le => Self::Utf16le,
            bun_core::NodeEncoding::Latin1 => Self::Latin1,
            bun_core::NodeEncoding::Ascii => Self::Ascii,
            bun_core::NodeEncoding::Base64 => Self::Base64,
            bun_core::NodeEncoding::Base64url => Self::Base64url,
            bun_core::NodeEncoding::Hex => Self::Hex,
            bun_core::NodeEncoding::Buffer => Self::Buffer,
        }
    }
}

pub(crate) fn assert_encoding_valid<'a>(
    cx: &mut JsScope<'a>,
    encoding: JsLocal<'a>,
) -> JsResult<()> {
    Encoding::assert(encoding.to_js(), cx.global(), Encoding::Utf8)?;
    Ok(())
}

impl Encoding {
    /// Caller must verify the value is a string
    pub(crate) fn from(slice: &[u8]) -> Option<Encoding> {
        ENCODING_MAP.get_ascii_case_insensitive(slice).copied()
    }

    /// Case-insensitive lookup against a `bun.String` without allocating
    /// (`bun.String.inMapCaseInsensitive`): UTF-16 code units are narrowed
    /// into a stack buffer (any non-ASCII unit ⇒ miss — no encoding name
    /// contains one) before the map lookup.
    pub(crate) fn from_bun_string(s: &bun_core::String) -> Option<Encoding> {
        s.in_map_case_insensitive(&ENCODING_MAP)
    }
}

impl Encoding {
    pub fn from_js(value: JSValue, global: &JSGlobalObject) -> JsResult<Option<Encoding>> {
        // `from_bun_string` narrows into a stack buffer — no `to_utf8()`
        // allocation needed for a short ASCII key.
        let str = bun_core::String::from_js(value, global)?;
        Ok(Self::from_bun_string(&str))
    }

    pub(crate) fn assert(
        value: JSValue,
        global_object: &JSGlobalObject,
        default: Encoding,
    ) -> JsResult<Encoding> {
        if value.is_falsey() {
            return Ok(default);
        }

        if !value.is_string() {
            return Err(Self::throw_encoding_error(global_object, value));
        }

        match Self::from_js_with_default_on_empty(value, global_object, default)? {
            Some(e) => Ok(e),
            None => Err(Self::throw_encoding_error(global_object, value)),
        }
    }

    pub(crate) fn from_js_with_default_on_empty(
        value: JSValue,
        global_object: &JSGlobalObject,
        default: Encoding,
    ) -> JsResult<Option<Encoding>> {
        let str = bun_core::String::from_js(value, global_object)?;
        if str.is_empty() {
            return Ok(Some(default));
        }
        Ok(Self::from(str.to_utf8().slice()))
    }

    pub(crate) fn throw_encoding_error(
        global_object: &JSGlobalObject,
        value: JSValue,
    ) -> jsc::JsError {
        global_object
            .err(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!(
                    "encoding '{}' is an invalid encoding",
                    value.fmt_string(global_object)
                ),
            )
            .throw()
    }

    /// `max_size` is a runtime arg (see `encode_with_size`); callers pass
    /// `EVP_MAX_MD_SIZE` etc.
    pub(crate) fn encode_with_max_size(
        self,
        global_object: &JSGlobalObject,
        max_size: usize,
        input: &[u8],
    ) -> JsResult<JSValue> {
        debug_assert!(
            input.len() <= max_size,
            "input length ({}) should not exceed max_size ({})",
            input.len(),
            max_size,
        );
        match self {
            Self::Buffer => jsc::ArrayBuffer::create_buffer(global_object, input),
            enc => crate::webcore::encoding::to_string(input, global_object, enc),
        }
    }

    pub fn to_js<'a>(self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        // `Encoding` is `#[repr(u8)]` matching BufferEncodingType.h.
        JsLocal::new(heap, WebCore_BufferEncodingType_toJS(heap, self))
    }
}

// Externs stay in this crate per PORTING.md §FFI: "If your file has externs
// and isn't already *_sys, leave them in place".
unsafe extern "C" {
    // Returns a cached string from `Bun::commonStrings`. It can allocate, but it does not throw or run JavaScript.
    safe fn WebCore_BufferEncodingType_toJS(heap: &JsHeap<'_>, encoding: Encoding) -> JSValue;
}

// ──────────────────────────────────────────────────────────────────────────

// LAYERING: single nominal `PathLike`/`PathOrFileDescriptor` live in
// `bun_jsc::node_path` so `bun_jsc::webcore_types::store::File::pathlike`
// and the `Store`/`Blob` constructors here share one type. This module
// re-exports them and layers the JS-argument-parsing helpers via the
// `PathLikeExt` / `PathOrFdExt` extension traits.
pub(crate) use bun_jsc::node_path::{PathLike, PathOrFileDescriptor};

/// `bun_runtime`-tier behaviour layered on `bun_jsc::node_path::PathLike`.
///
/// `thread_isolated_copy` / `slice` / `estimated_size` are
/// inherent on the lower-tier type (see `bun_jsc::node_path`); this trait
/// adds only the path-buffer slicers and JS-argument parsing that depend on
/// `bun_runtime` types (`Valid`, `ArgumentsSlice` cursor flow).
pub(crate) trait PathLikeExt {
    /// Replaces `buf` with the path.
    fn slice_z<'a>(&self, buf: &'a mut Path) -> &'a ZStr
    where
        Self: Sized;
    fn os_path(&self) -> Result<OSPath, NameTooLong>
    where
        Self: Sized;
    /// On Windows it is normalized unless it names a device, and `C:\a` can be longer than `MAX_PATH`.
    fn os_path_kernel32(&self, syscall: bun_sys::Tag) -> bun_sys::Maybe<OSPath>
    where
        Self: Sized;
    fn from_js(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathLike<'static>>>
    where
        Self: Sized;

    /// `from_js` + the `ERR_INVALID_ARG_TYPE` of Node's `validatePath` on
    /// `None`. Collapses the open-coded
    /// `?.ok_or_else(|| ctx.throw_invalid_arguments(...))?` repeated 22× in
    /// `node_fs.rs::args::*::from_js`.
    #[inline]
    fn from_js_required(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
        name: &str,
    ) -> JsResult<PathLike<'static>>
    where
        Self: Sized,
    {
        Self::from_js(ctx, arguments)?.ok_or_else(|| throw_invalid_path_type(ctx, arguments, name))
    }

    fn from_js_with_allocator(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathLike<'static>>>
    where
        Self: Sized;

    /// For a path that is stored rather than opened, like the target of a symlink: a relative one stays relative.
    fn from_js_as_written(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
        name: &str,
    ) -> JsResult<PathLike<'static>>
    where
        Self: Sized;

    fn from_js_resolved_by(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
        relative_paths: RelativePaths,
    ) -> JsResult<Option<PathLike<'static>>>
    where
        Self: Sized;
    /// Throws ENAMETOOLONG too; [`Self::from_js`] defers it for async bindings instead.
    fn from_bun_string(
        global: &JSGlobalObject,
        str: bun_core::String,
        will_be_async: bool,
    ) -> JsResult<PathLike<'static>>
    where
        Self: Sized;
}

/// `bun_runtime`-tier behaviour layered on `bun_jsc::node_path::PathOrFileDescriptor`.
pub(crate) trait PathOrFdExt {
    fn from_js(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathOrFileDescriptor<'static>>>
    where
        Self: Sized;
}

impl PathLikeExt for PathLike<'_> {
    fn slice_z<'a>(&self, buf: &'a mut Path) -> &'a ZStr {
        let sliced = self.slice();
        buf.set(sliced);
        if cfg!(windows) && bun_paths::is_absolute(sliced) {
            if bun_paths::has_leading_sep(sliced) {
                buf.add_current_drive();
            } else {
                buf.make_long_path();
                if sliced.ends_with(b"\\") {
                    buf.push_trailing_sep();
                }
            }
        }
        buf
    }

    #[inline]
    fn os_path(&self) -> Result<OSPath, NameTooLong> {
        let mut path = OSPath::from(self.slice());
        bun_paths::to_native_in_place(path.as_mut_slice());
        // The names that get appended are those of files.
        if crate::permission::is_enabled() {
            path.make_long_path();
        }
        path.check_len()
    }

    #[inline]
    fn os_path_kernel32(&self, syscall: bun_sys::Tag) -> bun_sys::Maybe<OSPath> {
        let sliced = self.slice();
        #[cfg(not(windows))]
        {
            let _ = syscall;
            Ok(OSPath::from(sliced))
        }
        #[cfg(windows)]
        {
            let is_device = matches!(
                *sliced,
                [b'/' | b'\\', b'/' | b'\\', b'.' | b'?', b'/' | b'\\', ..]
            );
            let mut path = match is_device || sliced.is_empty() {
                true => Path::from(sliced),
                false => Path::join(&[sliced]),
            };
            let keeps_sep = is_device
                || bun_paths::root(&path).len() == path.len()
                || bun_paths::has_leading_sep(sliced) && sliced.ends_with(b"\\");
            if !keeps_sep {
                path.truncate(bun_paths::without_trailing_sep(&path).len());
            }
            path.add_current_drive();
            bun_sys::long_path(&path, syscall).map_err(|err| err.with_path(sliced))
        }
    }

    fn from_js(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathLike<'static>>> {
        Self::from_js_with_allocator(ctx, arguments)
    }

    fn from_js_with_allocator(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathLike<'static>>> {
        // The common road: a string, and no folder of an executable to start from.
        let Some(arg) = arguments.next() else {
            return Ok(None);
        };
        if arg.js_type() == jsc::JSType::String && !may_mean_another_path() {
            let str = arg.to_bun_string(ctx)?;
            arguments.eat();
            let path = path_like_from_string(ctx, str, arguments.will_be_async())?;
            return Valid::path_length(path, ctx, arguments).map(Some);
        }
        Self::from_js_resolved_by(ctx, arguments, RelativePaths::StartAtWorkingDirectory)
    }

    fn from_js_as_written(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
        name: &str,
    ) -> JsResult<PathLike<'static>> {
        Self::from_js_resolved_by(ctx, arguments, RelativePaths::StayAsWritten)?
            .ok_or_else(|| throw_invalid_path_type(ctx, arguments, name))
    }

    fn from_js_resolved_by(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
        relative_paths: RelativePaths,
    ) -> JsResult<Option<PathLike<'static>>> {
        let will_be_async = arguments.will_be_async();
        let from_string =
            |str: bun_core::String| path_like_resolved_by(ctx, str, relative_paths, will_be_async);
        let Some(arg) = arguments.next() else {
            return Ok(None);
        };
        use jsc::JSType;
        let path = match arg.js_type() {
            JSType::Uint8Array | JSType::DataView | JSType::ArrayBuffer => {
                let buffer = arg.as_array_buffer(ctx).unwrap_or_default();
                // JS can rewrite or free the bytes once they are checked. A path that is too long is not opened.
                let copy = match buffer.byte_len < MAX_PATH_BYTES {
                    true => buffer.try_copy_bytes(),
                    false => Some(Vec::new()),
                };
                let copy = copy.ok_or_else(|| ctx.throw_out_of_memory())?;
                let bytes = match copy.is_empty() {
                    true => buffer.byte_slice(),
                    false => &copy,
                };
                Valid::path_buffer(bytes, ctx)?;
                Valid::path_null_bytes(bytes, ctx)?;
                arguments.eat();
                if let Some(path) = find_path_meant(bytes, relative_paths) {
                    path
                } else if let Some(err) = Valid::path_too_long(bytes) {
                    return Valid::throw_or_defer_path_error(err, ctx, arguments).map(Some);
                } else {
                    PathLike::owned(copy)
                }
            }

            JSType::String | JSType::StringObject | JSType::DerivedStringObject => {
                let str = arg.to_bun_string(ctx)?;
                arguments.eat();
                from_string(str)?
            }
            _ => {
                if let Some(domurl) = jsc::webcore::DOMURL::cast(arg, ctx) {
                    use jsc::webcore::ToFileSystemPathError;
                    let heap = jsc::bindgen::JsHeap::from_global(ctx);
                    let str = match domurl.file_system_path(heap) {
                        Ok(s) => s,
                        Err(ToFileSystemPathError::Js(error)) => return Err(error),
                        Err(ToFileSystemPathError::NotFileUrl) => {
                            return Err(ctx
                                .err(
                                    jsc::ErrorCode::INVALID_URL_SCHEME,
                                    format_args!("URL must be a non-empty \"file:\" path"),
                                )
                                .throw());
                        }
                        Err(ToFileSystemPathError::InvalidPath) => {
                            return Err(ctx
                                .err(
                                    jsc::ErrorCode::INVALID_FILE_URL_PATH,
                                    format_args!("URL must be a non-empty \"file:\" path"),
                                )
                                .throw());
                        }
                        Err(ToFileSystemPathError::InvalidHost) => {
                            return Err(ctx
                                .err(
                                    jsc::ErrorCode::INVALID_FILE_URL_HOST,
                                    format_args!("URL must be a non-empty \"file:\" path"),
                                )
                                .throw());
                        }
                    };
                    // The path of a `file:` URL is never empty. What it encodes is not UTF-8.
                    if str.is_empty() {
                        return Err(ctx.throw_value(jsc::cpp::Bun__createURIMalformedError(ctx)));
                    }
                    arguments.eat();
                    from_string(str)?
                } else {
                    return Ok(None);
                }
            }
        };

        Valid::path_length(path, ctx, arguments).map(Some)
    }

    fn from_bun_string(
        global: &JSGlobalObject,
        str: bun_core::String,
        will_be_async: bool,
    ) -> JsResult<PathLike<'static>> {
        let relative_paths = RelativePaths::StartAtWorkingDirectory;
        let path = path_like_resolved_by(global, str, relative_paths, will_be_async)?;
        match Valid::path_too_long(path.slice()) {
            Some(err) => Err(global.throw_value(err.to_error_instance(global))),
            None => Ok(path),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RelativePaths {
    StartAtWorkingDirectory,
    StayAsWritten,
}

/// The system resolves a relative path against its own working directory, which is never a folder of the executable.
fn join_onto_working_directory_in_executable(path: &[u8]) -> Option<Vec<u8>> {
    let directory = bun_core::working_directory_in_executable()?;
    if path.is_empty() || bun_paths::is_absolute(path) || strings::contains_char(path, 0) {
        return None;
    }
    let mut joined = Path::resolve(&[directory, path]);
    joined.copy_trailing_sep_from(path);
    Some(joined.to_vec())
}

/// Whether `find_path_meant` may find another path than the one that is written.
#[inline]
fn may_mean_another_path() -> bool {
    bun_core::working_directory_in_executable().is_some()
        || bun_standalone_graph::has_written_files()
        || crate::permission::is_enabled()
}

/// The path that `path` means, where the system would take it for another: a relative one starts at the working directory of the program, and a file of the executable that the program has written is on the disk.
fn find_path_meant(path: &[u8], relative_paths: RelativePaths) -> Option<PathLike<'static>> {
    let joined = match relative_paths {
        RelativePaths::StartAtWorkingDirectory => join_onto_working_directory_in_executable(path)
            .or_else(|| bun_sys::permission::pin(path)),
        RelativePaths::StayAsWritten => None,
    };
    let on_disk = bun_standalone_graph::find_written_file(joined.as_deref().unwrap_or(path));
    let joined = on_disk.map(<[u8]>::into_vec).or(joined)?;
    Some(PathLike::Joined(Box::new(bun_jsc::node_path::JoinedPath {
        joined,
        written: path.to_vec(),
    })))
}

fn path_like_resolved_by(
    global: &JSGlobalObject,
    str: bun_core::String,
    relative_paths: RelativePaths,
    will_be_async: bool,
) -> JsResult<PathLike<'static>> {
    if may_mean_another_path()
        && let Some(path) = find_path_meant(str.to_utf8().slice(), relative_paths)
    {
        return Ok(path);
    }
    path_like_from_string(global, str, will_be_async)
}

/// `str` as a `PathLike`, NUL-checked; the caller checks the length ([`Valid::path_length`]).
fn path_like_from_string(
    global: &JSGlobalObject,
    str: bun_core::String,
    will_be_async: bool,
) -> JsResult<PathLike<'static>> {
    let utf8 = if will_be_async {
        str.into_utf8_with_string_thread_isolated()
    } else {
        str.into_utf8_with_string()
    };

    Valid::path_null_bytes(utf8.slice(), global)?;

    let shared = if will_be_async {
        PathLike::ThreadIsolatedString
    } else {
        PathLike::String
    };
    Ok(shared_or_utf8(global, utf8, shared, PathLike::Utf8))
}

/// `shared(utf8)` when the UTF-8 bytes are read out of `utf8`'s WTF string
/// (costs nothing to keep both); otherwise only the transcoded copy, reported
/// to the GC, as `owned(..)`.
fn shared_or_utf8<T>(
    global: &JSGlobalObject,
    utf8: Utf8WithString,
    shared: impl FnOnce(Utf8WithString) -> T,
    owned: impl FnOnce(Utf8Bytes<'static>) -> T,
) -> T {
    if utf8.is_shared() {
        return shared(utf8);
    }
    let utf8 = utf8.into_utf8();
    if let Utf8Bytes::Owned(transcoded) = &utf8 {
        global.vm().report_extra_memory(transcoded.len());
    }
    owned(utf8)
}

// ──────────────────────────────────────────────────────────────────────────

pub(crate) struct Valid;

impl Valid {
    /// The ENAMETOOLONG the syscall would return: no `PathBuffer` fits this path plus its NUL.
    pub(crate) fn path_too_long(path: &[u8]) -> Option<bun_sys::SystemError> {
        if path.len() < MAX_PATH_BYTES {
            return None;
        }
        let mut system_error =
            bun_sys::Error::from_code(bun_sys::E::ENAMETOOLONG, bun_sys::Tag::open)
                .with_path(path)
                .to_system_error();
        system_error.syscall = bun_core::String::DEAD;
        Some(system_error)
    }

    #[inline]
    pub(crate) fn path_length(
        path: PathLike<'static>,
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<PathLike<'static>> {
        if path.slice().len() < MAX_PATH_BYTES {
            return Ok(path);
        }
        Self::path_length_slow(path, ctx, arguments)
    }

    #[cold]
    fn path_length_slow(
        path: PathLike<'static>,
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<PathLike<'static>> {
        match Self::path_too_long(path.slice()) {
            Some(err) => Self::throw_or_defer_path_error(err, ctx, arguments),
            None => Ok(path),
        }
    }

    /// Sync bindings throw; async ones get it as their `deferred_error` and a placeholder path.
    fn throw_or_defer_path_error(
        err: bun_sys::SystemError,
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<PathLike<'static>> {
        let jsc::CallKind::Async { deferred_error } = &mut arguments.call else {
            return Err(ctx.throw_value(err.to_error_instance(ctx)));
        };
        if deferred_error.is_none() {
            *deferred_error = Some(Box::new(err));
        }
        Ok(PathLike::default())
    }

    pub(crate) fn path_buffer(slice: &[u8], ctx: &JSGlobalObject) -> JsResult<()> {
        if slice.is_empty() {
            return Err(
                ctx.throw_invalid_arguments(format_args!("Invalid path buffer: can't be empty"))
            );
        }
        Ok(())
    }

    pub(crate) fn path_null_bytes(slice: &[u8], global: &JSGlobalObject) -> JsResult<()> {
        Self::no_null_bytes(slice, "path", "a string, Uint8Array, or URL", global)
    }

    pub(crate) fn no_null_bytes(
        slice: &[u8],
        name: &str,
        accepts: &str,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        if strings::index_of_char(slice, 0).is_none() {
            return Ok(());
        }
        Err(global
            .err(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!(
                    "The argument '{name}' must be {accepts} without null bytes. Received {}",
                    bun_fmt::quote(slice)
                ),
            )
            .throw())
    }
}

// ──────────────────────────────────────────────────────────────────────────

pub(crate) struct VectorArrayBuffer {
    pub value: JSValue,
    /// Initialized bytes, which live as long as `self`.
    buffers: Vec<IoVecMut<'static>>,
    /// The collected elements, in order. Rooted (and their backing stores
    /// pinned), along with `value`, from `from_js(.., pin: true)` until drop.
    pub(crate) views: Vec<JSValue>,
    /// The pinned elements over a non-shared `WebAssembly.Memory`. A pin doesn't stop `grow()`
    /// from freeing the memory's block.
    wasm: Vec<WasmElement>,
    /// The bytes of the small elements of an async write, which are not in `views`.
    copied: Vec<u8>,
    /// For each span of `copied`, in order: its position in `buffers` and its length.
    copied_spans: Vec<(usize, usize)>,
    pinned: bool,
}

struct WasmElement {
    /// Its position in `buffers`.
    index: usize,
    view: JSValue,
    /// The native bytes its iovec points to.
    native: Option<PinnedArrayBuffer>,
}

impl Drop for VectorArrayBuffer {
    /// Releases the roots and pins taken by `from_js(.., pin: true)` (JS thread).
    fn drop(&mut self) {
        if !self.pinned {
            return;
        }
        for view in &self.views {
            view.unpin_array_buffer();
            view.unprotect();
        }
        self.value.unprotect();
    }
}

unsafe extern "C" {
    fn Bun__JSArray__collectBufferSpans(
        global_object: &JSGlobalObject,
        value: JSValue,
        pin_buffers: bool,
        ctx: *mut std::ffi::c_void,
        append: unsafe extern "C" fn(
            ctx: *mut std::ffi::c_void,
            element: JSValue,
            data: *mut u8,
            byte_len: usize,
            is_wasm_memory: bool,
        ),
        copy: Option<
            unsafe extern "C" fn(ctx: *mut std::ffi::c_void, data: *const u8, byte_len: usize),
        >,
    ) -> i32;
}

unsafe extern "C" fn append_buffer_span(
    ctx: *mut std::ffi::c_void,
    element: JSValue,
    data: *mut u8,
    byte_len: usize,
    is_wasm_memory: bool,
) {
    // SAFETY: `ctx` is the `&mut VectorArrayBuffer` passed to
    // `Bun__JSArray__collectBufferSpans` by `from_js` below, alive for the
    // duration of the call.
    let out = unsafe { &mut *ctx.cast::<VectorArrayBuffer>() };
    let (data, byte_len) = if data.is_null() || byte_len == 0 {
        (core::ptr::dangling_mut(), 0)
    } else {
        (data, byte_len)
    };
    if is_wasm_memory {
        out.wasm.push(WasmElement {
            index: out.buffers.len(),
            view: element,
            native: None,
        });
    }
    // SAFETY: the backing store of `element`. It is pinned, or no JS runs before the I/O. See `from_js`.
    out.buffers
        .push(unsafe { IoVecMut::from_raw(data, byte_len) });
    out.views.push(element);
}

unsafe extern "C" fn copy_buffer_span(
    ctx: *mut std::ffi::c_void,
    data: *const u8,
    byte_len: usize,
) {
    // SAFETY: as in `append_buffer_span`.
    let out = unsafe { &mut *ctx.cast::<VectorArrayBuffer>() };
    // SAFETY: the storage of a view that is not empty. No JS runs during this call.
    let bytes = unsafe { core::slice::from_raw_parts(data, byte_len) };
    out.copied.extend_from_slice(bytes);
    match out.copied_spans.last_mut() {
        // On Windows each span is a write of its own, which a message pipe keeps apart.
        Some((index, len)) if cfg!(unix) && *index + 1 == out.buffers.len() => *len += byte_len,
        _ => {
            out.copied_spans.push((out.buffers.len(), byte_len));
            // SAFETY: it is empty. `from_js` fills it in once `copied` has stopped growing.
            let placeholder = unsafe { IoVecMut::from_raw(core::ptr::dangling_mut(), 0) };
            out.buffers.push(placeholder);
        }
    }
}

impl VectorArrayBuffer {
    /// Collect an array of ArrayBufferViews into iovecs. Every element is read
    /// before any raw pointer is taken, so user code run by an indexed read (a
    /// getter, a proxy trap) cannot free a backing store that has already been
    /// captured.
    ///
    /// `pin` is required when the spans outlive this call (async I/O): `val` and
    /// each element are rooted and each backing store is pinned against detach
    /// until the value drops. `read` says whether the I/O writes to the spans; if so, call
    /// [`write_back`](Self::write_back) after it.
    pub(crate) fn from_js(
        global_object: &JSGlobalObject,
        val: JSValue,
        pin: bool,
        read: bool,
    ) -> JsResult<VectorArrayBuffer> {
        let mut out = VectorArrayBuffer {
            value: val,
            buffers: Vec::new(),
            views: Vec::new(),
            wasm: Vec::new(),
            copied: Vec::new(),
            copied_spans: Vec::new(),
            pinned: false,
        };
        bun_jsc::validation_scope!(scope, global_object);
        // SAFETY: `out` outlives the call; the callback only dereferences the
        // ctx pointer it is handed.
        let status = unsafe {
            Bun__JSArray__collectBufferSpans(
                global_object,
                val,
                pin,
                (&raw mut out).cast(),
                append_buffer_span,
                (pin && !read).then_some(copy_buffer_span),
            )
        };
        scope.assert_exception_presence_matches(status == -1);
        if pin {
            // The C++ side already pinned each backing store; root the views
            // themselves so a getter-returned element that is not reachable
            // from `value` survives until completion. Set `pinned` even on
            // failure so `Drop` balances the elements collected before the error.
            out.pinned = true;
            for view in &out.views {
                view.protect();
            }
            val.protect();
        }
        match status {
            0 => {
                let mut start = out.copied.as_mut_ptr();
                for &(index, len) in &out.copied_spans {
                    // SAFETY: the spans add up to `copied`, which is not touched again until drop.
                    out.buffers[index] = unsafe { IoVecMut::from_raw(start, len) };
                    start = start.wrapping_add(len);
                }
                for element in &mut out.wasm {
                    let pinned = if read {
                        PinnedArrayBuffer::root(global_object, element.view).map(|mut pinned| {
                            let len = pinned.byte_len;
                            pinned.write_to_scratch_if_wasm(0, len);
                            pinned
                        })
                    } else {
                        PinnedArrayBuffer::root_read_only(global_object, element.view)
                    };
                    let Some(pinned) = pinned else {
                        return Err(global_object.throw_out_of_memory());
                    };
                    let mut bytes: jsc::ArrayBuffer = *pinned;
                    let bytes = bytes.byte_slice_mut();
                    // SAFETY: `pinned` keeps the bytes until `write_back`, which clears `buffers`.
                    out.buffers[element.index] =
                        unsafe { IoVecMut::from_raw(bytes.as_mut_ptr(), bytes.len()) };
                    element.native = Some(pinned);
                }
                Ok(out)
            }
            -1 => Err(jsc::JsError::Thrown),
            2 => Err(global_object.throw_out_of_memory()),
            _ => {
                Err(global_object
                    .throw_invalid_arguments(format_args!("Expected ArrayBufferView[]")))
            }
        }
    }

    pub(crate) fn writable(&self) -> &[IoVecMut<'_>] {
        &self.buffers
    }

    pub(crate) fn readable(&self) -> &[IoVec<'_>] {
        // SAFETY: see `buffers`.
        unsafe { IoVecMut::assume_init(&self.buffers) }
    }

    /// Runs on the JS thread after a read of `bytes_read` bytes, which filled the spans in order.
    /// See [`PinnedArrayBuffer::write_back`].
    pub(crate) fn write_back(&mut self, bytes_read: usize) {
        let (mut start, mut counted) = (0, 0);
        for mut element in self.wasm.drain(..) {
            start += self.buffers[counted..element.index]
                .iter()
                .map(IoVecMut::size)
                .sum::<usize>();
            counted = element.index;
            if let Some(pinned) = &mut element.native {
                pinned.write_back(bytes_read.saturating_sub(start));
            }
        }
        self.buffers.clear();
    }
}

// ──────────────────────────────────────────────────────────────────────────

pub(crate) fn mode_from_js(ctx: &JSGlobalObject, value: JSValue) -> JsResult<Option<Mode>> {
    let mode_int: u32 = if value.is_number() {
        validators::validate_uint32(ctx, value, format_args!("mode"), false)?
    } else {
        if value.is_undefined_or_null() {
            return Ok(None);
        }

        // Node gates on `typeof value === 'string'`, so a `new String(...)`
        // wrapper falls through to the number-only validator.
        if !value.is_string_literal() {
            return Err(ctx.throw_invalid_argument_type_value(b"mode", b"number", value));
        }

        // An easier method of constructing the mode is to use a sequence of
        // three octal digits (e.g. 765). The left-most digit (7 in the example),
        // specifies the permissions for the file owner. The middle digit (6 in
        // the example), specifies permissions for the group. The right-most
        // digit (5 in the example), specifies the permissions for others.

        let str_view = value.to_js_string_view(ctx)?;
        let utf8 = str_view.to_utf8();
        let slice = utf8.slice();

        // Node validates mode strings against /^[0-7]+$/ before parsing.
        if slice.is_empty() || !slice.iter().all(|b| (b'0'..=b'7').contains(b)) {
            let actual = JSGlobalObject::inspect_for_error_message(ctx, value)?;
            return Err(ctx
                .err(
                    jsc::ErrorCode::INVALID_ARG_VALUE,
                    format_args!(
                        "The argument 'mode' must be a 32-bit unsigned integer or an octal string. Received {}",
                        actual
                    ),
                )
                .throw());
        }

        // Node range-checks the parsed octal string with the same validateUint32
        // as numeric modes (> u32::MAX is ERR_OUT_OF_RANGE). `slice` is already
        // [0-7]+, so the only parse error is Overflow; u64::MAX stays out of range.
        let parsed = strings::parse_int::<u64>(slice, 8).unwrap_or(u64::MAX);
        validators::validate_uint32(
            ctx,
            JSValue::js_number_from_uint64(parsed),
            format_args!("mode"),
            false,
        )?
    };

    Ok(Some(mode_int as Mode))
}

// ──────────────────────────────────────────────────────────────────────────

// LAYERING: `Clone for PathOrFileDescriptor` and the `SerializeTag` enum now
// live alongside the type in `bun_jsc::node_path` (orphan rules forbid the
// foreign-type impl here). Re-export the tag so downstream
// `crate::node::types::PathOrFileDescriptorSerializeTag` paths keep resolving.
pub(crate) use bun_jsc::node_path::PathOrFileDescriptorSerializeTag;

impl PathOrFdExt for PathOrFileDescriptor<'_> {
    #[inline]
    fn from_js(
        ctx: &JSGlobalObject,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Option<PathOrFileDescriptor<'static>>> {
        let Some(first) = arguments.next() else {
            return Ok(None);
        };

        if let Some(fd) = Fd::from_js_validated(first, ctx)? {
            arguments.eat();
            return Ok(Some(PathOrFileDescriptor::Fd(fd)));
        }

        match PathLike::from_js_with_allocator(ctx, arguments)? {
            Some(path) => Ok(Some(PathOrFileDescriptor::Path(path))),
            None => Ok(None),
        }
    }
}

// Drop: unref()s the path string if it is a PathLike (via PathLike's Drop).
// Does nothing for file descriptors, **does not** close file descriptors.
// (No explicit `impl Drop` needed — field drop of PathLike handles it.)

// ──────────────────────────────────────────────────────────────────────────

/// Non-exhaustive set of flag values; newtype over c_int.
#[repr(transparent)]
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct FileSystemFlags(c_int);

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum FileSystemFlagsKind {
    Access,
    CopyFile,
}

impl FileSystemFlags {
    // `pub type TagType = c_int;` would be an inherent associated
    // type (unstable). Dropped — callers use `c_int` directly.

    /// Open file for appending. The file is created if it does not exist.
    pub(crate) const A: Self = Self(O::APPEND | O::WRONLY | O::CREAT);
    /// Open file for reading. An exception occurs if the file does not exist.
    pub(crate) const R: Self = Self(O::RDONLY);
    /// Open file for writing. The file is created (if it does not exist) or truncated (if it exists).
    pub(crate) const W: Self = Self(O::TRUNC | O::CREAT | O::WRONLY);

    #[inline]
    pub(crate) fn as_int(self) -> c_int {
        self.0
    }
}

impl FileSystemFlags {
    pub(crate) fn from_js(ctx: &JSGlobalObject, val: JSValue) -> JsResult<Option<FileSystemFlags>> {
        if val.is_number() {
            // Match Node's stringToFlags, which runs validateInt32 on a numeric
            // `flags`: accept any integer-valued number in the int32 range,
            // regardless of whether JSC boxed it as an int32 or a double. Go's
            // `syscall/js` bridge reads arguments out of wasm memory with
            // getFloat64, so valid flags like 578 (O_RDWR|O_CREAT|O_TRUNC)
            // arrive double-boxed and must not be rejected.
            let number = validators::validate_int32(ctx, val, "flags", i32::MIN..=i32::MAX)?;
            let flags = number.max(0);
            // On Windows, numeric flags from fs.constants (e.g. O_CREAT=0x100)
            // use the platform's native MSVC/libuv values which differ from the
            // internal bun.O representation. Convert them here so downstream
            // code that operates on bun.O flags works correctly.
            #[cfg(windows)]
            {
                use bun_sys::windows_format::open_flags::{TEMPORARY, UV_TEMPORARY, from_uv};
                let is_temporary = flags & UV_TEMPORARY != 0 && crate::permission::is_enabled();
                let temporary = if is_temporary { TEMPORARY } else { 0 };
                return Ok(Some(FileSystemFlags(from_uv(flags) | temporary)));
            }
            #[cfg(not(windows))]
            {
                return Ok(Some(FileSystemFlags(flags)));
            }
        }

        if val.is_undefined_or_null() {
            return Ok(None);
        }

        // Node switches on the value with strict equality, so only primitive
        // strings can match; `new String("w")` and every other object throw.
        if val.is_string_literal() {
            let str = val.to_js_string_view(ctx)?;
            // The longest valid flag string is 3 bytes ("as+" etc).
            if str.length() >= 1 && str.length() <= 3 {
                let key_slice = str.to_utf8();
                if let Some(flags) = FILE_SYSTEM_FLAGS_MAP.get(key_slice.slice()).copied() {
                    return Ok(Some(FileSystemFlags(flags)));
                }
            }
        }

        let actual = JSGlobalObject::inspect_for_error_message(ctx, val)?;
        Err(ctx
            .err(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!("The argument 'flags' is invalid. Received {}", actual),
            )
            .throw())
    }

    /// Equivalent of GetValidFileMode, which is used to implement fs.access and copyFile
    pub(crate) fn from_js_number_only(
        global: &JSGlobalObject,
        value: JSValue,
        kind: FileSystemFlagsKind,
    ) -> JsResult<FileSystemFlags> {
        // Allow only int32 or null/undefined values.
        let Some(float) = value.get_number() else {
            if value.is_undefined_or_null() {
                return Ok(FileSystemFlags(match kind {
                    FileSystemFlagsKind::Access => 0,   // F_OK
                    FileSystemFlagsKind::CopyFile => 0, // constexpr int kDefaultCopyMode = 0;
                }));
            }
            return Err(global
                .err(
                    jsc::ErrorCode::INVALID_ARG_TYPE,
                    format_args!("mode must be int32 or null/undefined"),
                )
                .throw());
        };
        const MIN: i32 = 0;
        const MAX: i32 = 7;
        if let Some(int) = value.get_int32() {
            if int < MIN || int > MAX {
                return Err(global
                    .err(
                        jsc::ErrorCode::OUT_OF_RANGE,
                        format_args!("mode is out of range: >= 0 and <= 7"),
                    )
                    .throw());
            }
            Ok(FileSystemFlags(int))
        } else {
            if float.is_nan() || float.is_infinite() || float < MIN as f64 || float > MAX as f64 {
                return Err(global
                    .err(
                        jsc::ErrorCode::OUT_OF_RANGE,
                        format_args!("mode is out of range: >= 0 and <= 7"),
                    )
                    .throw());
            }
            Ok(FileSystemFlags(float as i32))
        }
    }
}

bun_core::comptime_string_map! {
    /// Node's `stringToFlags` table. Case-sensitive: uppercase spellings
    /// ("W", "A+", ...) are rejected by Node with ERR_INVALID_ARG_VALUE.
    static FILE_SYSTEM_FLAGS_MAP: c_int = {
        b"r" => O::RDONLY,
        b"w" => O::TRUNC | O::CREAT | O::WRONLY,
        b"a" => O::APPEND | O::CREAT | O::WRONLY,
        b"r+" => O::RDWR,
        b"w+" => O::TRUNC | O::CREAT | O::RDWR,
        b"a+" => O::APPEND | O::CREAT | O::RDWR,
        b"rs" => O::RDONLY | O::SYNC,
        b"sr" => O::RDONLY | O::SYNC,
        b"wx" => O::TRUNC | O::CREAT | O::WRONLY | O::EXCL,
        b"xw" => O::TRUNC | O::CREAT | O::WRONLY | O::EXCL,
        b"ax" => O::APPEND | O::CREAT | O::WRONLY | O::EXCL,
        b"xa" => O::APPEND | O::CREAT | O::WRONLY | O::EXCL,
        b"as" => O::APPEND | O::CREAT | O::WRONLY | O::SYNC,
        b"sa" => O::APPEND | O::CREAT | O::WRONLY | O::SYNC,
        b"rs+" => O::RDWR | O::SYNC,
        b"sr+" => O::RDWR | O::SYNC,
        b"wx+" => O::TRUNC | O::CREAT | O::RDWR | O::EXCL,
        b"xw+" => O::TRUNC | O::CREAT | O::RDWR | O::EXCL,
        b"ax+" => O::APPEND | O::CREAT | O::RDWR | O::EXCL,
        b"xa+" => O::APPEND | O::CREAT | O::RDWR | O::EXCL,
        b"as+" => O::APPEND | O::CREAT | O::RDWR | O::SYNC,
        b"sa+" => O::APPEND | O::CREAT | O::RDWR | O::SYNC,
    };
}

// ──────────────────────────────────────────────────────────────────────────

/// A class representing a directory stream.
///
/// Created by {@link opendir}, {@link opendirSync}, or `fsPromises.opendir()`.
///
/// ```js
/// import { opendir } from 'fs/promises';
///
/// try {
///   const dir = await opendir('./');
///   for await (const dirent of dir)
///     console.log(dirent.name);
/// } catch (err) {
///   console.error(err);
/// }
/// ```
///
/// When using the async iterator, the `fs.Dir` object will be automatically
/// closed after the iterator exits.
/// @since v12.12.0
pub(crate) struct Dirent {
    pub name: bun_core::String,
    /// `DEAD`, only in a list of one directory: that of the first entry. A clone for each is two atomic operations.
    pub path: bun_core::String,
    // not publicly exposed
    pub(crate) kind: DirentKind,
}

pub(crate) type DirentKind = bun_sys::FileKind;

// Externs stay in this crate per PORTING.md §FFI: "If your file has externs
// and isn't already *_sys, leave them in place".
// `&JSGlobalObject` / `&mut bun_core::String` are ABI-identical to non-null
// pointers; `Option<&mut *mut JSString>` uses the niche-optimization layout
// (`*mut *mut JSString`), so the validity proof lives in the type signature.
unsafe extern "C" {
    safe fn Bun__JSDirentObjectConstructor(global: &JSGlobalObject) -> JSValue;
    safe fn Bun__Dirent__toJS(
        global: &JSGlobalObject,
        kind: i32,
        name: bun_core::String,
        path: bun_core::String,
        cached_previous_path_jsvalue: Option<&mut *mut jsc::JSString>,
    ) -> JSValue;
}

impl Dirent {
    pub(crate) fn get_constructor(global: &JSGlobalObject) -> JSValue {
        Bun__JSDirentObjectConstructor(global)
    }

    pub(crate) fn into_js(
        self,
        global_object: &JSGlobalObject,
        cached_previous_path_jsvalue: Option<&mut *mut jsc::JSString>,
    ) -> JsResult<JSValue> {
        use bun_errno::uv::{
            UV_DIRENT_BLOCK, UV_DIRENT_CHAR, UV_DIRENT_DIR, UV_DIRENT_FIFO, UV_DIRENT_FILE,
            UV_DIRENT_LINK, UV_DIRENT_SOCKET, UV_DIRENT_UNKNOWN,
        };
        let kind_int: i32 = match self.kind {
            DirentKind::File => UV_DIRENT_FILE,
            DirentKind::BlockDevice => UV_DIRENT_BLOCK,
            DirentKind::CharacterDevice => UV_DIRENT_CHAR,
            DirentKind::Directory => UV_DIRENT_DIR,
            // event_port is deliberate there.
            DirentKind::EventPort | DirentKind::NamedPipe => UV_DIRENT_FIFO,
            DirentKind::UnixDomainSocket => UV_DIRENT_SOCKET,
            DirentKind::SymLink => UV_DIRENT_LINK,
            DirentKind::Whiteout | DirentKind::Door | DirentKind::Unknown => UV_DIRENT_UNKNOWN,
        };
        bun_jsc::from_js_host_call(global_object, || {
            Bun__Dirent__toJS(
                global_object,
                kind_int,
                self.name,
                self.path,
                cached_previous_path_jsvalue,
            )
        })
    }
}

// ──────────────────────────────────────────────────────────────────────────

pub(crate) enum PathOrBlob {
    Path(PathOrFileDescriptor<'static>),
    Blob(Box<Blob>),
}

impl PathOrBlob {
    pub(crate) fn from_js_no_copy(
        ctx: &JSGlobalObject,
        args: &mut ArgumentsSlice,
    ) -> JsResult<PathOrBlob> {
        if let Some(path) = PathOrFileDescriptor::from_js(ctx, args)? {
            return Ok(PathOrBlob::Path(path));
        }

        let Some(arg) = args.next_eat() else {
            return Err(ctx.throw_invalid_argument_type_value(
                b"destination",
                b"path, file descriptor, or Blob",
                JSValue::UNDEFINED,
            ));
        };
        if let Some(blob) = arg.as_class_ref::<Blob>() {
            return Ok(PathOrBlob::Blob(Box::new(blob.dupe())));
        }
        Err(ctx.throw_invalid_argument_type_value(
            b"destination",
            b"path, file descriptor, or Blob",
            arg,
        ))
    }
}
