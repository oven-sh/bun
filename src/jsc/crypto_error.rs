//! What BoringSSL has to say about a failure, as Node reports it.
#![forbid(unsafe_code)]

use bstr::BStr;
use bun_crypto::error::Errors;

use crate::JSObject;
use crate::bindgen::{Error, JsLocal, JsScope, Result};

impl<'a> JsScope<'a> {
    /// With `fallback` for a message if there is no error to report.
    #[cold]
    pub fn crypto_error(&mut self, errors: &Errors, fallback: &str) -> Error<'a> {
        match self.create_crypto_error(errors, fallback) {
            Ok(error) => Error::from_value(error),
            Err(error) => error,
        }
    }

    /// Node assigns the properties, so an inherited setter runs.
    fn create_crypto_error(&mut self, errors: &Errors, fallback: &str) -> Result<'a, JsLocal<'a>> {
        let message = errors.message();
        let message = BStr::new(message.as_deref().unwrap_or(fallback.as_bytes()));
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
        if let Some(origin) = errors.origin() {
            for (name, text) in [
                ("library", origin.library),
                ("function", origin.function),
                ("reason", &origin.reason),
                ("code", &origin.code),
            ] {
                let text = self.heap.create_latin1_string(text);
                error.set_named(self, name, text.as_value())?;
            }
        }
        Ok(value)
    }
}
