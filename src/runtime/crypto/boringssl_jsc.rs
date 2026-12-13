//! JSC bridge for BoringSSL error formatting. Keeps `src/boringssl/` free of JSC types.

use bun_boringssl_sys as boring;
use bun_core::{CStrRef, EncodedSlice};
use bun_jsc::{EncodedSliceJsc as _, JSGlobalObject, JSValue};

fn non_empty(string: CStrRef<'_>) -> Option<&[u8]> {
    Some(string.to_cstr().to_bytes()).filter(|bytes| !bytes.is_empty())
}

/// `err_code` was popped off the error queue. The entries behind it belong to the same failure,
/// so they are dropped here instead of surfacing in a later, unrelated error.
pub(crate) fn err_to_js(global: &JSGlobalObject, err_code: u32) -> JSValue {
    boring::ERR_clear_error();

    // The message is the raw ERR_error_string output
    // ("error:0b000074:X.509 certificate routines:OPENSSL_internal:..."),
    // exactly what Node built against BoringSSL produces - no prefix.
    let mut outbuf = [0u8; 128 + 1];
    let error_message = boring::error_string(err_code, &mut outbuf);
    if error_message.is_empty() {
        return global
            .err(
                bun_jsc::ErrorCode::BORINGSSL,
                format_args!("An unknown BoringSSL error occurred: {}", err_code),
            )
            .to_js();
    }

    // A plain Error carrying Node's library/function/reason/code decomposition
    // of the OpenSSL error, the way ThrowCryptoError builds it: the code is
    // ERR_OSSL_<LIB>_<REASON> (or ERR_SSL_<REASON> for the SSL library).
    let err = EncodedSlice::utf8(error_message).to_error_instance(global);

    if let Some(library) = non_empty(boring::ERR_lib_error_string(err_code)) {
        err.put(
            global,
            b"library",
            EncodedSlice::latin1(library).to_js(global),
        );
    }
    if let Some(function) = non_empty(boring::ERR_func_error_string(err_code)) {
        err.put(
            global,
            b"function",
            EncodedSlice::latin1(function).to_js(global),
        );
    }
    // SAFETY: nothing in the block below calls `strerror`.
    if let Some(reason) = non_empty(unsafe { boring::ERR_reason_error_string(err_code) }) {
        err.put(
            global,
            b"reason",
            EncodedSlice::latin1(reason).to_js(global),
        );

        let lib = bun_crypto::library_prefix(boring::ERR_GET_LIB(err_code));
        // Don't generate codes like "ERR_OSSL_SSL_".
        let prefix = if lib == "SSL_" { "" } else { "OSSL_" };
        let mut code = Vec::with_capacity(4 + prefix.len() + lib.len() + reason.len());
        code.extend_from_slice(b"ERR_");
        code.extend_from_slice(prefix.as_bytes());
        code.extend_from_slice(lib.as_bytes());
        code.extend_from_slice(reason);
        err.put(global, b"code", EncodedSlice::latin1(&code).to_js(global));
    }

    err
}
