//! `Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming` — lives here rather
//! than in `bun_jsc::JSGlobalObject` because the body inspects `Response`/`Body`/
//! `Blob`/`ReadableStream`, which are `bun_runtime` types (forward-dep of
//! `bun_jsc`).
//!
//! C++ calls this via `jsc.host_fn.wrap3` — i.e. plain C ABI with the three
//! original arguments, returning a possibly-empty `JSValue` (empty == thrown).

use bun_core::ffi::FfiSlice;
use bun_core::strings;
use bun_jsc::{ErrorCode, JSGlobalObject, JSValue, JsError, JsResult};

use crate::generated_bindgen::response::js_Response;
use crate::webcore::blob::{self, Any as AnyBlob, BlobExt};
use crate::webcore::body::{BodyMixin as _, Unusable, Value as BodyValue};
use crate::webcore::{ReadableStream, Response};

bun_opaque::opaque_handle! {
    /// `JSC::Wasm::StreamingCompiler`.
    struct StreamingCompiler;
}

unsafe extern "C" {
    safe fn JSC__Wasm__StreamingCompiler__addBytes(
        compiler: &StreamingCompiler,
        bytes: FfiSlice<'_>,
    );
}

fn get_body_stream_or_bytes_for_wasm_streaming(
    this: &JSGlobalObject,
    response_value: JSValue,
    streaming_compiler: &StreamingCompiler,
) -> JsResult<JSValue> {
    // `WebAssembly.compileStreaming` / `instantiateStreaming`, C++ host functions, call this.
    let context = this.bun_vm().context_of_caller();
    let response = match response_value.as_class_ref::<Response>() {
        Some(r) => r,
        None => {
            if js_Response::is_instance(response_value) {
                crate::webcore::body::refuse_if_of_another_thread(this, response_value)?;
            }
            return Err(this.throw_invalid_argument_type_value2(
                b"source",
                // "an Promise" is byte-for-byte what Node's ERR_INVALID_ARG_TYPE
                // formatter emits for an uppercase-initial non-class entry.
                b"an instance of Response or an Promise resolving to Response",
                response_value,
            ));
        }
    };

    {
        let content_type_slice = response.get_content_type();
        let content_type: &[u8] = match &content_type_slice {
            Some(ct) => ct.slice(),
            None => b"null",
        };

        // https://webassembly.github.io/spec/web-api/#compile-a-potential-webassembly-response
        // requires a byte-case-insensitive match for `application/wasm`. Parameters
        // are disallowed, so this is a whole-value compare, not an essence check.
        if !strings::eql_case_insensitive_ascii(content_type, b"application/wasm", true) {
            return Err(this
                .err(
                    ErrorCode::WEBASSEMBLY_RESPONSE,
                    format_args!(
                        "WebAssembly response has unsupported MIME type '{}'",
                        bstr::BStr::new(content_type)
                    ),
                )
                .throw());
        }
        // `content_type_slice` drops here.
    }

    if !response.is_ok() {
        return Err(this
            .err(
                ErrorCode::WEBASSEMBLY_RESPONSE,
                format_args!(
                    "WebAssembly response has status code {}",
                    response.status_code()
                ),
            )
            .throw());
    }

    if response.body_unusable(this) == Some(Unusable::Disturbed) {
        return Err(this
            .err(
                ErrorCode::WEBASSEMBLY_RESPONSE,
                format_args!("WebAssembly response body has already been used"),
            )
            .throw());
    }

    // Holding `body = response.get_body_value()` as a single live pointer
    // through `getBodyReadableStream` would overlap two `&mut` borrows
    // of the body, so we re-borrow per use and capture scalars.
    {
        let body = response.get_body_value();
        if let BodyValue::Error(err) = body {
            return Err(this.throw_value(err.to_js(this)));
        }

        // We're done validating. From now on, deal with extracting the body.
        body.to_blob_if_possible();
    }

    if matches!(response.get_body_value(), BodyValue::Locked(_)) {
        if let Some(stream) = response.get_body_readable_stream() {
            return Ok(stream.value());
        }
    }

    let body = response.get_body_value();
    let any_blob: AnyBlob = match body {
        BodyValue::Locked(_) => match body.try_use_as_any_blob() {
            Some(b) => b,
            None => return body.to_readable_stream(&this.js_thread(context)),
        },
        _ => body.use_as_any_blob(),
    };

    if let AnyBlob::Blob(blob) = &any_blob
        && blob
            .store()
            .is_some_and(|store| !matches!(store.data, blob::store::Data::Bytes(_)))
    {
        // This is a file or an S3 object, which aren't accessible synchronously.
        // (using any_blob.slice() would return a bogus empty slice)

        // Logic from JSC.WebCore.Body.Value.toReadableStream
        blob.resolve_size_for_stream();
        let size = blob.size.get();
        return ReadableStream::from_blob_copy_ref(&this.js_thread(context), blob, size);
    }

    // Push the blob contents into the streaming compiler; null signifies this has been done.
    JSC__Wasm__StreamingCompiler__addBytes(streaming_compiler, any_blob.slice().into());

    Ok(JSValue::NULL)
}

/// Plain C ABI
/// shim: returns `.zero` on thrown exception.
#[unsafe(no_mangle)]
extern "C" fn Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming(
    this: &JSGlobalObject,
    response_value: JSValue,
    streaming_compiler: &StreamingCompiler,
) -> JSValue {
    match get_body_stream_or_bytes_for_wasm_streaming(this, response_value, streaming_compiler) {
        Ok(v) => v,
        Err(JsError::OutOfMemory) => {
            let _ = this.throw_out_of_memory();
            JSValue::ZERO
        }
        Err(_) => JSValue::ZERO,
    }
}
