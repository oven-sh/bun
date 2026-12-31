//! Node's `ThrowCryptoError`, for `node:crypto` and WebCrypto. The rest uses `runtime/crypto/boringssl_jsc.rs`.
#![forbid(unsafe_code)]

use bstr::BStr;
use bun_crypto::{CryptoErrorStore, OpensslError};

use crate::bindgen::{Error, JsLocal, JsScope, Result};
use crate::{JSObject, JsResult};

impl<'a> JsScope<'a> {
    /// With `default_message` if there is no error to report.
    #[cold]
    pub fn crypto_error(&mut self, errors: &CryptoErrorStore, default_message: &str) -> Error<'a> {
        match self.decorated_crypto_error(errors, default_message) {
            Ok(error) => Error::from_value(error),
            Err(error) => error,
        }
    }

    #[cold]
    pub fn openssl_error(&mut self, error: &OpensslError) -> Error<'a> {
        self.crypto_error(&error.errors, error.default_message)
    }

    pub(crate) fn create_crypto_error(&mut self, packed_error: u32) -> JsResult<JsLocal<'a>> {
        let errors = CryptoErrorStore::from_primary_error(packed_error);
        (self.decorated_crypto_error(&errors, "")).map_err(|it| it.into_js_error(self.global()))
    }

    /// Node assigns the properties, so an inherited setter runs.
    fn decorated_crypto_error(
        &mut self,
        errors: &CryptoErrorStore,
        default_message: &str,
    ) -> Result<'a, JsLocal<'a>> {
        let message = errors.message();
        let message = BStr::new(message.as_deref().unwrap_or(default_message.as_bytes()));
        let value = self
            .heap
            .error(format_args!("{message}"))
            .into_value(self)?;
        let Some(error) = value.downcast::<JSObject>() else {
            return Ok(value);
        };
        if errors.stack().len() != 0 {
            let stack = (self.heap).create_array(errors.stack(), |heap, it| {
                Ok(heap.create_latin1_string(&it).as_value())
            })?;
            error.set_named(self, "opensslErrorStack", stack.as_value())?;
        }
        if let Some(details) = errors.details() {
            for (name, text) in [
                ("library", details.library),
                ("function", details.function),
                ("reason", &details.reason),
                ("code", &details.code),
            ] {
                let text = self.heap.create_latin1_string(text);
                error.set_named(self, name, text.as_value())?;
            }
        }
        Ok(value)
    }
}
